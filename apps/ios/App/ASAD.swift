import SwiftUI

@main
struct ASADApp: App {
    var body: some Scene {
        WindowGroup { Home() }
    }
}

import Translation
import AVFoundation

struct Job: Identifiable {
    let id = UUID()
    let a, from, to: String
    let forward: String?
}

// A view owns one translation session. Replacing the request also replaces its identity.
struct TranslateJob: View {
    let job: Job
    let done: (Job,String?) -> Void
    var body: some View {
        Color.clear.frame(height: 1)
            .translationTask(source: Locale.Language(identifier: job.from),
                             target: Locale.Language(identifier: job.to)) { session in
                do {
                    try await session.prepareTranslation()
                    let result = try await session.translate(job.a).targetText
                    try Task.checkCancellation()
                    await MainActor.run { done(job, result.trimmingCharacters(in: .whitespacesAndNewlines)) }
                } catch { await MainActor.run { done(job,nil) } }
            }
    }
}

enum Mode: String, CaseIterable { case conversation = "대화", earbud = "이어폰", counter = "창구", audience = "청중" }

struct Home: View {
    @Environment(\.scenePhase) private var phase
    @State private var safety = Safety()
    @State private var audio = Audio()
    @State private var recognizer = Recognizer()
    @State private var timing = Timing()
    @State private var mode = Mode.conversation
    @State private var from = "ko-KR"
    @State private var to = "en-US"
    @State private var low = false
    @State private var original = ""
    @State private var preview = ""
    @State private var translation = ""
    @State private var back = ""
    @State private var token = UUID()
    @State private var capture: Task<Void,Never>?
    @State private var recording = false
    @State private var busy = false
    @State private var approved = false
    @State private var fixed = false
    @State private var job: Job?
    @State private var status = "음성팩을 먼저 준비하거나 직접 입력하세요."
    @State private var room: Room?
    @State private var qr: UIImage?
    @State private var sending = false
    @State private var sent = false
    @State private var uncertain = false
    @State private var count = 0
    @State private var confirm = false
    private var locked: Bool { busy || job != nil || sending || uncertain }
    private var reasons: [String] { safety.assess(original,translation,from,to,back,fixed:fixed) }
    private func invalidate(keepTiming: Bool = false) {
        if !keepTiming { timing = Timing() }
        audio.stop()
        token = UUID()
        capture?.cancel()
        capture = nil
        recording = false
        busy = false
        job = nil
        preview = ""
        translation = ""
        back = ""
        fixed = false
        approved = false
        sent = false
    }
    private func clear() { invalidate(); original = ""; status = "새 발화를 시작하세요." }
    private func record() {
        clear()
        let id = token
        busy = true
        status = "마이크와 모델 준비 중"
        capture = Task {
            do {
                guard await AVAudioApplication.requestRecordPermission() else { throw Fault.audio }
                try Task.checkCancellation()
                try await recognizer.start(id,from,low:low)
                try Task.checkCancellation()
                let frames = try audio.start()
                recording = true
                status = "듣는 중 · 말이 끝나면 확정하세요."
                var n = 0
                for try await samples in frames {
                    try Task.checkCancellation()
                    n += samples.count
                    if n > 16000 * 45 { throw Fault.audio }
                    let text = try await recognizer.push(id,samples)
                    guard token == id else { throw Fault.interrupted }
                    preview = text
                }
                let value = try await recognizer.finish(id)
                guard token == id else { return }
                audio.stop()
                busy = false
                recording = false
                preview = ""
                original = value
                timing.mark("확정")
                status = value.isEmpty ? "인식 결과 없음 · 다시 말해 주세요." : "원문을 확인하고 번역하세요."
            } catch {
                await recognizer.cancel(id)
                if token == id { clear(); status = "녹음 중단 · 권한, 팩, 입력 장치와 45초 제한을 확인하세요." }
            }
        }
    }
    private func receive(_ j: Job, _ result: String?) {
        guard j.id == job?.id else { return }
        job = nil
        guard let result, !result.isEmpty, result.utf16.count <= 1200 else {
            status = "번역 보류 · 기기 언어팩과 지원 언어를 확인하세요."
            return
        }
        if let b = j.forward {
            translation = b
            back = result
            timing.mark("역번역")
            status = reasons.isEmpty ? "두 문장을 대조한 뒤 승인하세요." : "송출 보류 · 원문을 확인하세요."
        } else {
            timing.mark("번역")
            job = Job(a:result,from:to,to:from,forward:result)
            status = "역번역 확인 중"
        }
    }
    private var setup: some View {
        Section {
            Picker("방식", selection: $mode) {
                ForEach(Mode.allCases,id: \.self) { Text($0.rawValue).tag($0) }
            }.pickerStyle(.segmented)
            HStack {
                Picker("입력", selection: $from) {
                    Text("한국어").tag("ko-KR")
                    Text("English").tag("en-US")
                }
                Button { from = to } label: { Image(systemName:"arrow.left.arrow.right") }
                    .accessibilityLabel("언어 바꾸기").buttonStyle(.borderless)
                Text(to == "en-US" ? "English" : "한국어").bold()
            }
            Toggle("저부하 인식 실험", isOn: $low)
            Button("입력 음성팩 받기 · 무결성 확인") {
                clear()
                busy = true
                let id = token, code = from
                status = "공식 모델 확인 중"
                capture = Task {
                    do {
                        try await recognizer.install(code)
                        guard token == id else { return }
                        status = "음성팩 준비 완료"
                    } catch { if token == id { status = "팩 준비 실패" } }
                    if token == id { busy = false }
                }
            }
        } footer: { Text("음성팩 약 35~40MB. 번역은 기기 언어팩을 사용합니다. 이어폰 모드에서는 개인 오디오 출력을 확인합니다.") }
        .disabled(locked || room != nil)
        .onChange(of: from) { _, value in to = value == "ko-KR" ? "en-US" : "ko-KR"; clear() }
        .onChange(of: mode) { clear() }
    }
    private var input: some View {
        Section("입력") {
            if mode == .counter {
                Menu("검증된 창구 문구") {
                    ForEach(safety.phrases(from,to), id: \.self) { pair in
                        Button(pair[0]) {
                            clear(); original = pair[0]; translation = pair[1]; fixed = true
                            status = "고정 문구 · 두 문장을 확인하세요."
                        }
                    }
                }.disabled(locked)
            }
            if !preview.isEmpty { Text("임시 · " + preview).foregroundStyle(.secondary) }
            TextField("직접 입력 또는 전사 교정",text: Binding(get: { original }, set: { invalidate(); original = $0 }),axis:.vertical)
                .lineLimit(2...6).disabled(locked).autocorrectionDisabled()
            if recording {
                Button("녹음 종료 · 확정") { timing.begin(); recording = false; audio.finish(); status = "최종 인식 중" }
            } else if !locked {
                Button { record() } label: { Label("말하기",systemImage:"mic.fill") }
                Button("기기에서 번역 · 역번역") {
                    invalidate(keepTiming:true)
                    timing.mark("번역 요청")
                    job = Job(a:original,from:from,to:to,forward:nil)
                    status = "번역 중"
                }.disabled(original.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || original.utf16.count > 500)
            }
            if !uncertain && !sending { Button("취소 · 지우기",role:.destructive) { clear() } }
            Text(status).font(.footnote).foregroundStyle(.secondary)
            if !timing.message.isEmpty { Text(timing.message).font(.caption.monospacedDigit()) }
            if let job { TranslateJob(job:job,done:receive).id(job.id) }
        }
    }
    private var review: some View {
        Section("검토") {
            Text(translation).font(.title2.bold())
            if !back.isEmpty { Text("역번역 · " + back) }
            if !reasons.isEmpty {
                Text("보류 · " + reasons.joined(separator:" / ")).foregroundStyle(.red)
            } else if !approved {
                Button("원문과 번역을 확인했습니다") { approved = reasons.isEmpty; if approved { timing.mark("직접 승인") } }
            } else {
                Button("승인한 번역 듣기") {
                    guard approved, reasons.isEmpty else { return }
                    do { try audio.speak(translation,language:to,earbud:mode == .earbud) }
                    catch { status = "출력 장치와 음성을 확인하세요." }
                }
                Button("재생 중지") { audio.stop() }
            }
        }.disabled(sending)
    }
    private func connect() {
        let r = Room(from,to)
        sending = true
        let id = token
        Task {
            defer { sending = false }
            do {
                let image = try await r.open()
                guard token == id, phase == .active else { try? await r.close(); return }
                room = r; qr = image; count = 0; sent = false
            } catch { status = "방 생성 실패 · 웹의 접근 권한과 연결을 확인하세요." }
        }
    }
    private var audience: some View {
        Section("웹 청중") {
            if let room, let qr {
                Image(uiImage:qr).resizable().interpolation(.none).scaledToFit()
                    .frame(maxWidth:230).padding().background(.white).accessibilityLabel("청중 접속 QR")
                Text("받은 질문 \(count)개 · 원문과 승인 번역이 방에 공유됩니다.")
                Button(sent ? "송출됨" : uncertain ? "동일 문장 재시도" : "승인 문장 송출") {
                    guard approved, reasons.isEmpty, !sending, !sent else { return }
                    let a = original, b = translation, id = token
                    sending = true
                    Task {
                        defer { sending = false }
                        do {
                            try await room.send(a,b)
                            if token == id { timing.mark("서버 응답"); sent = true; uncertain = false; status = "송출 완료" }
                        } catch { guard self.room === room else { return }; uncertain = true; status = "전달 미확인 · 동일 문장을 재시도하거나 방을 종료하세요." }
                    }
                }.disabled(!approved || sending || sent || busy)
                Button("방 종료",role:.destructive) {
                    sending = true
                    Task {
                        defer { sending = false }
                        do { try await room.close(); self.room = nil; self.qr = nil; uncertain = false; clear() }
                        catch { status = "종료 미확인 · 연결을 확인하세요." }
                    }
                }.disabled(sending)
                Button("이 기기에서 연결 해제",role:.destructive) {
                    self.room = nil; self.qr = nil; uncertain = false; clear()
                    status = "방 종료는 미확인입니다. 서버 만료 전까지 자막이 남을 수 있습니다."
                    Task { try? await room.close()
                    }
                }.disabled(sending)
            } else {
                Button("청중 방 만들기") { confirm = true }.disabled(locked)
                    .confirmationDialog("기존 ASAD 웹에 연결할까요? QR을 가진 사람은 송출한 원문과 번역을 볼 수 있습니다.",isPresented:$confirm) {
                        Button("연결") { connect() }
                    }
            }
        }.task(id: room.map { ObjectIdentifier($0) }) {
            guard let room else { return }
            while !Task.isCancelled {
                do {
                    try await Task.sleep(for:.seconds(25))
                    let n = try await room.heartbeat()
                    if !Task.isCancelled { count = n }
                } catch {
                    if !Task.isCancelled { status = "방 연결 확인 실패 · 방이 만료됐을 수 있습니다." }
                }
            }
        }
    }
    var body: some View {
        NavigationStack {
            Form {
                setup
                input
                if !translation.isEmpty { review }
                if mode == .audience { audience }
                Section {
                    NavigationLink("Performance Lab") { Lab() }.disabled(locked || room != nil)
                    NavigationLink("모델과 라이선스") { Credits() }
                    Link("ASAD 웹 전체 기능",destination:URL(string:Room.site)!)
                }
            }.buttonStyle(.borderless).navigationTitle("ASAD")
        }
        .privacySensitive()
        .overlay { if phase != .active { Color(uiColor:.systemBackground).ignoresSafeArea() } }
        .onChange(of: phase) { _, state in
            if state != .active {
                audio.stop()
                if recording { clear() }
            }
            if state == .background {
                clear()
                uncertain = false
                if let r = room { room = nil; qr = nil; Task { try? await r.close() } }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for:AVAudioSession.interruptionNotification)) { _ in clear() }
        .onReceive(NotificationCenter.default.publisher(for:AVAudioSession.routeChangeNotification)) { event in
            guard let n = event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  n == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
            clear()
            status = "오디오 장치 연결 해제 · 중지했습니다."
        }
    }
}

struct Credits: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading,spacing:16) {
                Text("TinyASR · Telegram Messenger").font(.headline)
                Link("모델과 원본",destination:URL(string:"https://huggingface.co/TelegramMessenger/TinyASR")!)
                Text("평가 음성 · Google FLEURS (CC BY 4.0). 원본 WAV에서 16kHz 부동소수점 샘플을 추출합니다.")
                Link("FLEURS",destination:URL(string:"https://huggingface.co/datasets/google/fleurs")!)
                Link("CC BY 4.0",destination:URL(string:"https://creativecommons.org/licenses/by/4.0/")!)
                if let url = Bundle.main.url(forResource:"TinyASR-LICENSE",withExtension:"txt"),
                   let text = try? String(contentsOf:url,encoding:.utf8) {
                    Text(text).font(.caption)
                }
            }.padding()
        }.navigationTitle("모델과 라이선스")
    }
}
