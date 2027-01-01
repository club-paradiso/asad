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

final class BoundaryTests: XCTestCase {
    @MainActor func testViewerLink() async throws {
        let room = String(repeating:"a",count:32)
        XCTAssertEqual(try Room.viewer(room), "https://asad-what.vercel.app/audience#" + room)
        XCTAssertThrowsError(try Room.viewer(room + "&host=private"))
        XCTAssertThrowsError(try Room.viewer(String(repeating:"/",count:32)))
    }
    func testScoring() throws {
        XCTAssertEqual(Sample.normal("Ａ B, 123! 한글"),"ab123한글")
        XCTAssertEqual(Sample.distance("창구3","창구4"),1)
        XCTAssertEqual(Sample.distance("금지",""),2)
        var times = Timing()
        times.mark("승인")
        XCTAssertTrue(times.message.isEmpty)
        times.begin()
        times.mark("확정")
        XCTAssertTrue(times.message.contains("확정"))
    }
    func testUntrustedFile() {
        XCTAssertThrowsError(try Sample.rows(FileManager.default.temporaryDirectory,code:"ko"))
    }
}

final class PairedTests: XCTestCase {
    func testTenPaired() async throws {
        guard let url = Bundle(for: Self.self).url(forResource:"smoke",withExtension:"json") else {
            throw XCTSkip("Use fixture.py --paired for the full simulator check")
        }
        let folder = url.deletingLastPathComponent()
        let rows = try JSONDecoder().decode([Sample].self,from:Data(contentsOf:url))
        XCTAssertEqual(rows.count,10)
        let model = Recognizer(root:folder)
        var charTotal = 0
        for (i,sample) in rows.enumerated() {
            for low in [i % 2 == 1,i % 2 == 0] {
                let t = await Replay.run(sample,folder:folder,lang:"ko-KR",model:model,low:low,paced:false)
                XCTAssertTrue(t.ok)
                if !low { charTotal += t.chars }
                let data = try JSONEncoder().encode(t)
                print("ASAD_PAIRED " + String(decoding:data,as:UTF8.self))
            }
        }
        XCTAssertEqual(charTotal,387)
    }
}
