import Foundation
import CoreImage
import UIKit

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

@MainActor
final class Room {
    static let site = "https://asad-what.vercel.app"
    private var keys = [String:String]()
    private var seq = 0
    private var pending: (String,String)?
    private let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
    private let source: String
    private let target: String
    init(_ source: String, _ target: String) { self.source = source; self.target = target }
    deinit { session.invalidateAndCancel() }
    static func viewer(_ room: String) throws -> String {
        guard room.utf8.count == 32, room.range(of: "^[A-Za-z0-9_-]{32}$", options: .regularExpression) != nil
        else { throw Fault.invalid }
        return site + "/audience#" + room
    }
    private func post(_ values: [String:Any]) async throws -> [String:Any] {
        var r = URLRequest(url: URL(string: Self.site + "/api/audience")!, timeoutInterval: 12)
        r.httpMethod = "POST"
        r.setValue(Self.site, forHTTPHeaderField: "Origin")
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.httpBody = try JSONSerialization.data(withJSONObject: values.merging(keys) { _, secret in secret })
        let (data,response) = try await session.data(for: r)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let obj = try JSONSerialization.jsonObject(with: data) as? [String:Any] else { throw Fault.invalid }
        return obj
    }
    func open() async throws -> UIImage {
        let result = try await post(["action":"create","source":source,"targets":[target]])
        guard let room = result["room"] as? String, let host = result["host"] as? String,
              host.utf8.count == 32, let qr = CIFilter(name: "CIQRCodeGenerator") else { throw Fault.invalid }
        let url = try Self.viewer(room)
        keys = ["host":host,"room":room]
        qr.setValue(Data(url.utf8), forKey: "inputMessage")
        guard let output = qr.outputImage?.transformed(by: .init(scaleX: 8, y: 8)),
              let cg = CIContext().createCGImage(output, from: output.extent) else { throw Fault.invalid }
        return UIImage(cgImage: cg)
    }
    func send(_ a: String, _ b: String) async throws {
        if let p = pending, p != (a,b) { throw Fault.invalid }
        pending = (a,b)
        let line: [String:Any] = ["seq":seq+1,"revision":1,"original":a,"translations":[target:b]]
        let result = try await post(["action":"publish","line":line])
        guard result["ok"] as? Bool == true else { throw Fault.invalid }
        pending = nil
        seq += 1
    }
    func heartbeat() async throws -> Int {
        let result = try await post(["action":"inbox"])
        return (result["questions"] as? [Any])?.count ?? 0
    }
    func close() async throws { _ = try await post(["action":"end"]) }
}
