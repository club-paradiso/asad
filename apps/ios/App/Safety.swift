import Foundation
import JavaScriptCore

@MainActor
final class Safety {
    private let context = JSContext()
    init() {
        if let url = Bundle.main.url(forResource: "safety", withExtension: "js"),
           let script = try? String(contentsOf: url, encoding: .utf8) {
            context?.evaluateScript(script)
        }
    }
    private func call(_ name: String, _ args: [Any]) -> [Any]? {
        guard let context, context.exception == nil,
              let api = context.objectForKeyedSubscript("ASAD"), api.isObject,
              let result = api.invokeMethod(name, withArguments: args),
              result.isArray, context.exception == nil else { return nil }
        return result.toArray()
    }
    func assess(_ a: String, _ b: String, _ from: String, _ to: String, _ back: String, fixed: Bool = false) -> [String] {
        call("assess", [a,b,from,to,back,fixed]) as? [String] ?? ["검사기 오류"]
    }
    func phrases(_ from: String, _ to: String) -> [[String]] {
        (call("phrases", [from,to]) as? [[String]] ?? []).filter {
            $0.count == 2 && assess($0[0], $0[1], from, to, "", fixed: true).isEmpty
        }
    }
}
