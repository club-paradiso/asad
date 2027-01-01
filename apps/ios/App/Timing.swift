import Foundation

// Relative monotonic intervals only. Server acknowledgement is not viewer display.
struct Timing {
    private var start: Double?
    private(set) var stamps: [(String,Int)] = []
    mutating func begin() { start = Replay.clock(); stamps = [] }
    mutating func mark(_ name: String) {
        if let start { stamps.append((name,Int((Replay.clock()-start)*1000))) }
    }
    var message: String {
        guard !stamps.isEmpty else { return "" }
        return "종료 버튼부터 누적 ms · " + stamps.map { "\($0.0) \($0.1)" }.joined(separator:"  /  ")
    }
}
