import XCTest
@testable import ASAD

final class NativeTests: XCTestCase {
    func testEvents() throws {
        var t = Transcript()
        try t.apply(#"[{"type":"partial","tail":[{"text":"100"}]}]"#)
        XCTAssertEqual(t.final, "")
        try t.apply(#"[{"type":"commit","words":[{"text":"10"},{"text":"원","join":true}]}]"#)
        XCTAssertEqual(t.final, "10원")
        try t.apply(#"[{"type":"replace","words":[{"text":"20원"}]}]"#)
        XCTAssertEqual(t.final, "20원")
        XCTAssertThrowsError(try t.apply("null"))
    }
    @MainActor func testSafety() async {
        let s = Safety()
        XCTAssertFalse(s.phrases("ko-KR", "en-US").isEmpty)
        XCTAssertTrue(s.assess("안녕하세요", "Hello", "ko-KR", "en-US", "안녕하세요").isEmpty)
        for (a,b) in [("3층", "4th floor"), ("촬영 금지", "Take photos"), ("안녕", "<script>"), ("안녕하세요", "")] {
            XCTAssertFalse(s.assess(a,b,"ko-KR","en-US",a,fixed:true).isEmpty)
        }
        XCTAssertFalse(s.assess("안녕하세요", "Hello", "ko-KR", "en-US", "").isEmpty)
    }
    func testIntegrity() throws {
        let m = try Manifest.read()
        XCTAssertEqual(m.packs.count, 5)
        let url = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: url) }
        try Data("corrupt".utf8).write(to: url)
        XCTAssertThrowsError(try m.check(url, "ko.tzf.gz"))
    }
    func testRust() async throws {
        let bundle = Bundle(for: Self.self)
        guard let url = bundle.url(forResource: "speech", withExtension: "f32") else {
            throw XCTSkip("Run scripts/fixture.py before generating the project")
        }
        let model = Recognizer(root: url.deletingLastPathComponent())
        let data = try Data(contentsOf: url)
        let samples = data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
        XCTAssertEqual(samples.count, 168960)
        for low in [false,true] {
            let id = UUID()
            try await model.start(id, "ko-KR", low: low)
            do {
                _ = try await model.push(UUID(), [0])
                XCTFail("stale frame")
            } catch Fault.invalid {}
            let start = ContinuousClock.now
            for i in stride(from: 0, to: samples.count, by: 800) {
                _ = try await model.push(id, Array(samples[i..<min(i+800,samples.count)]))
            }
            let value = try await model.finish(id)
            print("TinyASR fixture low=\(low) total=\(start.duration(to: .now)) chars=\(value.count)")
            XCTAssertTrue(value.contains("데이터"))
            XCTAssertTrue(value.contains("인류"))
        }
    }
}
