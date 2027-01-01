import SwiftUI
import UniformTypeIdentifiers
import AVFoundation

struct Sample: Decodable {
    let path, reference, sha: String
    let n: Int

    static func rows(_ folder: URL, code: String) throws -> [Sample] {
        struct Pin: Decodable { let n: Int; let manifest: String }
        guard let url = Bundle.main.url(forResource: "tinyasr-inputs", withExtension: "json"),
              let pin = try JSONDecoder().decode([String:Pin].self, from: Data(contentsOf:url))[code] else {
            throw Fault.invalid
        }
        let raw = try Data(contentsOf: folder.appending(path:"rows.json"))
        guard digest(raw) == pin.manifest else { throw Fault.integrity }
        let list = try JSONDecoder().decode([Sample].self, from:raw)
        guard list.count == pin.n, Set(list.map(\.sha)).count == pin.n else { throw Fault.invalid }
        return list
    }

    func read(_ folder: URL) throws -> [Float] {
        let raw = try Data(contentsOf:folder.appending(path:path))
        guard digest(raw) == sha, let r = raw.range(of:Data("data".utf8)),
              r.upperBound + 4 + 4*n <= raw.count else { throw Fault.integrity }
        let start = r.upperBound + 4
        return raw.withUnsafeBytes { bytes in
            (0..<n).map { bytes.loadUnaligned(fromByteOffset: start+4*$0,as:Float.self) }
        }
    }

    static func normal(_ s: String) -> String {
        String(s.precomposedStringWithCompatibilityMapping.lowercased().unicodeScalars.filter {
            CharacterSet.alphanumerics.contains($0) || CharacterSet.nonBaseCharacters.contains($0)
        })
    }
    static func distance(_ a: String, _ b: String) -> Int {
        let x = Array(a.unicodeScalars), y = Array(b.unicodeScalars)
        var d = Array(0...y.count)
        for (i,c) in x.enumerated() {
            var e = [i+1]
            for (j,k) in y.enumerated() {
                e.append(min(e[j]+1,d[j+1]+1,d[j]+(c == k ? 0 : 1)))
            }
            d = e
        }
        return d[y.count]
    }
}

// Do not export any speech, transcripts, room credentials, file paths or device IDs.
struct Trial: Codable {
    let sha: String
    let low: Bool
    let seconds: Double
    let chars: Int
    var errors: Int?
    var prepareMS, pushMS, finishMS, tailMS, rtf: Double?
    var thermal: Int = -1
    var battery: Float?
    var ok = false
}

struct LabReport: Codable {
    let platform, language, build, os: String
    let load, planned: Int
    let paced, soak: Bool
    let manifest: String
    var trials: [Trial] = []
    var elapsed: Double = 0
    var status = "running"
    var overview: String {
        [false,true].map { low in
            let all = trials.filter { $0.low == low }
            let valid = all.filter(\.ok)
            let tails = valid.compactMap(\.tailMS).sorted()
            let n = valid.reduce(0){$0+$1.chars}
            let errors = valid.compactMap(\.errors).reduce(0,+)
            let cer = n == 0 ? "—" : String(format:"%.2f%%",Double(errors)*100/Double(n))
            let p95 = tails.isEmpty ? "—" : "\(Int(tails[Int(ceil(Double(tails.count)*0.95))-1])) ms"
            return "\(low ? "저부하" : "기본") · 완료 \(valid.count)/\(all.count) · CER \(cer) · ASR 꼬리 p95 \(p95)"
        }.joined(separator:"\n")
    }
}

enum Replay {
    static func clock() -> Double { ProcessInfo.processInfo.systemUptime }
    static func run(_ sample: Sample, folder: URL, lang: String, model: Recognizer,
                    low: Bool, paced: Bool) async -> Trial {
        let seconds = Double(sample.n)/16000
        let ref = Sample.normal(sample.reference)
        var t = Trial(sha:sample.sha,low:low,seconds:seconds,chars:ref.unicodeScalars.count)
        let id = UUID()
        do {
            let pcm = try sample.read(folder)
            let start = clock()
            try await model.start(id,lang,low:low)
            let ready = clock()
            t.prepareMS = (ready-start)*1000
            var cost = 0.0
            for p in stride(from:0,to:pcm.count,by:800) {
                try Task.checkCancellation()
                let end = min(p+800,pcm.count)
                if paced {
                    let gap = ready+Double(end)/16000-clock()
                    if gap > 0 { try await Task.sleep(for:.seconds(gap)) }
                }
                let before = clock()
                _ = try await model.push(id,Array(pcm[p..<end]))
                cost += clock()-before
            }
            let before = clock()
            let result = try await model.finish(id)
            let done = clock()
            t.finishMS = (done-before)*1000
            t.pushMS = cost*1000
            t.rtf = (cost+done-before)/seconds
            if paced { t.tailMS = max(0,(done-ready-seconds)*1000) }
            t.errors = Sample.distance(ref,Sample.normal(result))
            t.ok = !Sample.normal(result).isEmpty
        } catch { await model.cancel(id) }
        return t
    }
}

struct Lab: View {
    @Environment(\.scenePhase) private var phase
    @State private var model = Recognizer()
    @State private var folderPicker = false
    @State private var running = false
    @State private var paced = true
    @State private var soak = false
    @State private var language = "ko-KR"
    @State private var info = "공개 평가 폴더를 선택하세요."
    @State private var load = 0
    @State private var task: Task<Void,Never>?
    @State private var result: URL?
    private var platform: String {
        #if targetEnvironment(simulator)
        return "simulator"
        #else
        return UIDevice.current.model
        #endif
    }
    private func run(_ folder: URL) async {
        let scoped = folder.startAccessingSecurityScopedResource()
        defer { if scoped { folder.stopAccessingSecurityScopedResource() } }
        let device = UIDevice.current
        let monitoring = device.isBatteryMonitoringEnabled, awake = UIApplication.shared.isIdleTimerDisabled
        device.isBatteryMonitoringEnabled = true
        UIApplication.shared.isIdleTimerDisabled = true
        defer { device.isBatteryMonitoringEnabled = monitoring; UIApplication.shared.isIdleTimerDisabled = awake }
        do {
            let code = String(language.prefix(2))
            let samples = try Sample.rows(folder,code:code)
            let pin = digest(try Data(contentsOf:folder.appending(path:"rows.json")))
            let revision = Bundle.main.url(forResource:"revision",withExtension:"txt")
            var report = LabReport(platform:platform,language:language,
                build:revision.flatMap { try? String(contentsOf:$0,encoding:.utf8) } ?? "unknown",
                os:device.systemVersion,load:load,planned:samples.count*2,paced:paced,soak:soak,manifest:pin)
            let workers = (0..<load).map { _ in
                Task.detached(priority:.utility) {
                    var data = Data(repeating:42,count:65536)
                    while !Task.isCancelled {
                        data[0] = digest(data).utf8.first ?? 0
                        await Task.yield()
                    }
                }
            }
            defer { workers.forEach { $0.cancel() } }
            let start = Replay.clock()
            let url = FileManager.default.temporaryDirectory.appending(path:"ASAD-\(UUID().uuidString).json")
            var index = 0
            outer: repeat {
                let sample = samples[index % samples.count]
                for low in [index % 2 == 1,index % 2 == 0] {
                    if Task.isCancelled { report.status = "cancelled"; break outer }
                    if ProcessInfo.processInfo.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue ||
                        (device.batteryLevel >= 0 && device.batteryLevel < 0.15 && device.batteryState == .unplugged) {
                        report.status = "thermal-or-battery-stop"; break outer
                    }
                    var t = await Replay.run(sample,folder:folder,lang:language,model:model,low:low,paced:paced)
                    t.thermal = ProcessInfo.processInfo.thermalState.rawValue
                    if device.batteryLevel >= 0 { t.battery = device.batteryLevel }
                    report.trials.append(t)
                    report.elapsed = Replay.clock()-start
                    info = "\(Int(report.elapsed))초 · \(report.trials.count)회\n" + report.overview
                    if report.trials.count % 10 == 0 { try JSONEncoder().encode(report).write(to:url,options:.atomic) }
                    if report.trials.count >= 4 && report.trials.suffix(4).allSatisfy({ !$0.ok }) {
                        report.status = "engine-or-data-failure"; break outer
                    }
                }
                index += 1
            } while soak ? report.elapsed < 5400 : index < samples.count
            if report.status == "running" { report.status = Task.isCancelled ? "cancelled" : "finished" }
            info = report.status + "\n" + report.overview
            try JSONEncoder().encode(report).write(to:url,options:.atomic)
            result = url
        } catch { info = "평가 폴더·해시·파일 접근 권한을 확인하세요." }
    }
    var body: some View {
        Form {
            Section("기기 · " + platform) {
                Picker("음성팩",selection:$language) {
                    ForEach(["ko-KR","en-US","zh-CN","ja-JP","vi-VN"],id:\.self) { Text($0) }
                }
                Button("선택한 음성팩 받기") {
                    running = true
                    task = Task {
                        defer { running = false }
                        do { try await model.install(language); info = "음성팩 준비 완료" }
                        catch { info = "다운로드 또는 파일 검증 실패" }
                    }
                }
                Picker("병렬 CPU 작업",selection:$load) { ForEach([0,2,4],id:\.self) { Text("\($0)") } }
                Toggle("실시간 속도로 재생",isOn:$paced)
                Toggle("90분 반복",isOn:$soak)
                Button("평가 폴더 선택 · 시작") { folderPicker = true }
            }.disabled(running)
            Section("측정 결과") {
                Text(info)
                if running { Button("중지",role:.destructive) { task?.cancel() } }
                if let result { ShareLink(item:result) { Label("비식별 JSON 내보내기",systemImage:"square.and.arrow.up") } }
                Text("마지막 파일 프레임부터 확정까지 측정합니다. 마이크·번역·승인·화면 도착 시간은 별도입니다.").font(.footnote)
            }
        }.buttonStyle(.borderless).navigationTitle("Performance Lab")
        .fileImporter(isPresented:$folderPicker,allowedContentTypes:[.folder]) { pick in
            guard let folder = try? pick.get() else { return }
            running = true
            result = nil
            task = Task { await run(folder); running = false }
        }.onDisappear { task?.cancel() }
        .onChange(of:phase) { _, state in if state == .background { task?.cancel() } }
    }
}
