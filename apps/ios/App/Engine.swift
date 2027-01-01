import Foundation
import CryptoKit

enum Fault: Error { case integrity, missing, engine, audio, invalid, interrupted }

struct Manifest: Decodable {
    struct Pin: Decodable { let bytes: Int; let sha256: String }
    let revision: String
    let packs: [String: [String]]
    let assets: [String: Pin]

    static func read() throws -> Self {
        guard let url = Bundle.main.url(forResource: "assets", withExtension: "json") else { throw Fault.missing }
        return try JSONDecoder().decode(Self.self, from: Data(contentsOf: url))
    }

    func check(_ file: URL, _ name: String) throws {
        guard let pin = assets[name] else { throw Fault.invalid }
        let raw = try Data(contentsOf: file, options: .mappedIfSafe)
        guard raw.count == pin.bytes, digest(raw) == pin.sha256 else { throw Fault.integrity }
    }
}

func digest(_ raw: Data) -> String {
    SHA256.hash(data: raw).map { String(format: "%02x", $0) }.joined()
}

struct Transcript {
    struct Word: Decodable { let text: String; let join: Bool? }
    struct Event: Decodable { let type: String; let words, open, tail: [Word]? }
    private(set) var final = ""
    private(set) var preview = ""
    private func render(_ words: [Word]) -> String {
        words.map { ($0.join == true ? "" : " ") + $0.text }.joined()
    }
    mutating func apply(_ json: String) throws {
        for e in try JSONDecoder().decode([Event].self, from: Data(json.utf8)) {
            switch e.type {
            case "partial": preview = render((e.open ?? []) + (e.tail ?? []))
            case "commit", "replace":
                guard let words = e.words else { throw Fault.invalid }
                final = ((e.type == "replace" ? "" : final) + render(words)).trimmingCharacters(in: .whitespaces)
                preview = ""
            case "eou": break
            default: throw Fault.invalid
            }
        }
    }
}

// All C objects and temporary C strings stay on one executor. Never reuse a session.
actor Recognizer {
    private var model: OpaquePointer?
    private var session: OpaquePointer?
    private var loaded = ""
    private var transcript = Transcript()
    private var owner: UUID?
    private let root: URL

    init(root: URL = URL.cachesDirectory.appending(path: "TinyASR")) { self.root = root }
    deinit {
        if let session { tinyasr_session_free(session) }
        if let model { tinyasr_free(model) }
    }

    func install(_ language: String) async throws {
        let m = try Manifest.read()
        guard let pack = m.packs[language]?.last else { throw Fault.invalid }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        for name in ["silero_vad.onnx.gz", pack] {
            let dest = root.appending(path: name)
            if (try? m.check(dest, name)) != nil { continue }
            let path = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/\(m.revision)/models/\(name)"
            guard let url = URL(string: path) else { throw Fault.invalid }
            let (tmp, response) = try await URLSession(configuration: .ephemeral).download(from: url)
            defer { try? FileManager.default.removeItem(at: tmp) }
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Fault.missing }
            try m.check(tmp, name)
            try Task.checkCancellation()
            try Data(contentsOf: tmp, options: .mappedIfSafe).write(to: dest, options: .atomic)
        }
    }

    private func expand(_ name: String, _ m: Manifest) throws -> URL {
        let url = root.appending(path: name)
        try m.check(url, name)
        let dest = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        guard let file = gzopen(url.path, "rb") else { throw Fault.integrity }
        defer { gzclose(file) }
        FileManager.default.createFile(atPath: dest.path, contents: nil)
        do {
            let out = try FileHandle(forWritingTo: dest)
            defer { try? out.close() }
            var buf = [UInt8](repeating: 0, count: 65536)
            while true {
                let n = gzread(file, &buf, 65536)
                guard n >= 0 else { throw Fault.integrity }
                if n == 0 { return dest }
                try out.write(contentsOf: Data(buf.prefix(Int(n))))
            }
        } catch { try? FileManager.default.removeItem(at: dest); throw error }
    }

    func start(_ id: UUID, _ language: String, low: Bool) throws {
        try Task.checkCancellation()
        guard session == nil, tinyasr_version() == 10 else { throw Fault.engine }
        let m = try Manifest.read()
        guard let p = m.packs[language], p.count == 2 else { throw Fault.invalid }
        var error = [CChar](repeating: 0, count: 512)
        if loaded != language || model == nil {
            if let model { tinyasr_free(model) }
            model = nil
            let weight = try expand(p[1], m)
            defer { try? FileManager.default.removeItem(at: weight) }
            let vad = try expand("silero_vad.onnx.gz", m)
            defer { try? FileManager.default.removeItem(at: vad) }
            model = tinyasr_load_file(weight.path, vad.path, &error, 512)
            guard model != nil else { throw Fault.engine }
            loaded = language
        }
        try Task.checkCancellation()
        session = tinyasr_session_new(model, p[0], nil, 1, low ? 1 : 0, &error, 512)
        guard session != nil else { throw Fault.engine }
        owner = id
        transcript = Transcript()
    }

    func push(_ id: UUID, _ pcm: [Float]) throws -> String {
        guard owner == id, let session, !pcm.isEmpty, pcm.count <= 4096,
              pcm.allSatisfy({ $0.isFinite && abs($0) <= 1 }),
              let raw = tinyasr_session_push(session, pcm, pcm.count) else { throw Fault.invalid }
        try transcript.apply(String(cString: raw))
        return transcript.final + transcript.preview
    }

    func finish(_ id: UUID) throws -> String {
        guard owner == id, let session else { throw Fault.interrupted }
        defer { cancel(id) }
        guard let raw = tinyasr_session_finish(session) else { throw Fault.engine }
        try transcript.apply(String(cString: raw))
        return transcript.final
    }

    func cancel(_ id: UUID) {
        guard owner == id else { return }
        if let session { tinyasr_session_free(session) }
        session = nil
        owner = nil
        transcript = Transcript()
    }
}
