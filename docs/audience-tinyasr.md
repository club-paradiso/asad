# ASAD에서 TinyASR 사용 및 검증

## 사용 범위

- [진행자 화면](https://asad-what.vercel.app/audience/host)에서 발표 언어를 고르고 ‘TinyASR 기기 음성인식 준비’를 누른다. 한국어, 영어(미국), 중국어(간체), 일본어, 베트남어를 지원한다. 발표 언어를 변경하면 기존 인식기를 닫는다. 번역 언어와 번역팩은 별도로 설정한다. 공유를 시작한 뒤 마이크를 켜고 매 문장의 원문과 번역을 확인한다. 오인식하면 교정하거나 건너뛴다.
- [이어폰 통역](https://asad-what.vercel.app/listen)은 한국어↔영어 기기 번역팩이 열렸을 때만 선택할 수 있다. 이어폰 확인 중 받은 소리는 폐기한다. 기존 번역 검증, 제한 시간, 밀린 문장 처리와 사용자 음성 출력 설정을 따른다. 오프라인은 기기에 번역팩과 페이지가 준비된 동안 자막만 제공한다.
- [한 화면으로 대화하기](https://asad-what.vercel.app/#express)에서는 ‘음성으로 질문 찾기’로 한국어 질문을 찾는다. 공백과 일부 문장부호를 제외하고 등록 질문과 일치해야 한다. 사용자가 질문을 선택하고 별도로 보여 주기 전에는 상대방 화면이 바뀌지 않는다.
- TinyASR는 기본적으로 꺼져 있다. 실패해도 자동으로 다른 인식기로 넘기지 않는다. 사용을 끝내고 설정에서 해제하면 기존 입력 방식을 선택할 수 있다. ‘TinyASR 팩 전체 삭제’는 이 브라우저의 전용 모델 캐시만 지운다. Live 통합, Counter, Whisper 및 Web Speech의 기존 선택과 자격 조건은 그대로 유지한다.

## 처리 경계

기기에서 사용자가 준비를 요청하면 [TinyASR](https://github.com/dkaraush/tinyasr/tree/82df8aaa266baacd80f54f80459028dd24e55b31) WASM과 [TelegramMessenger의 모델](https://huggingface.co/TelegramMessenger/TinyASR/tree/e536ec4abc61625b162a37275b9bdb6b23c1cc5d/models)을 받는다. 모델, VAD, WASM은 [매니페스트](../src/audience/tinyasr/assets.json)에 버전, 바이트 수와 SHA-256을 고정했다. 한국어의 첫 요청량은 약 40.6 MB다. 저장된 파일도 열 때마다 검증한다. SIMD, Web Worker, Web Crypto, 캐시와 gzip 스트림이 필요하다. [Apache 2.0](../public/tinyasr/LICENSE.txt) 라이선스가 포함되어 있다. 모델과 평가용 음성은 저장소에 넣지 않는다.

ASAD는 이 경로의 원음을 외부에 보내거나 파일로 저장하지 않는다. 다운로드 서버에는 일반적인 접속 정보가 전달된다. 발표 모드의 승인된 자막은 기존 공유 서버에 전송된다. 로컬 서버 번역을 별도로 선택하면 해당 기능의 기존 전송 범위를 따른다. 오프라인 모델 저장만으로 공유 서버와 모든 앱 화면의 오프라인 작동을 보장하지 않는다.

- 마이크 입력은 16 kHz 모노로 약 50 ms씩 처리한다. 시작 전 250 ms를 유지하며 음성이 350 ms 미만인 구간은 폐기한다. 무음 500 ms 또는 길이 14초에서 구간을 닫는다. 반향 억제를 요청하면 구간 전체를 모아서 처리한다. 작업 적체와 응답 정지에 상한을 두고 마이크를 멈추면 과거 응답을 무시한다.
- 진행자용 임시 원문은 공개 대기열에 추가하지 않는다. ‘TinyASR 중간 원문 미리 번역’은 실험용이며 기본값은 꺼짐이다. 일반 한국어 발표에서 이 옵션과 매 문장 검토가 켜져 있고 기기 내 한영 OPUS 경로를 사용할 때만, 300 ms 동안 바뀌지 않은 저위험 가설을 구간당 한 번 미리 번역할 수 있다. 준비 원고·용어, 담당 통역사, 가속 경로, 대기열이 있으면 생략한다. 확정 원문과 일치하고 같은 채널에서 검사를 통과한 결과만 쓴다. 취소된 ONNX 계산이 끝날 때까지 연산 자원을 쓸 수 있다.
- 확정문에는 기존의 등록 문구, 원고, 용어 및 담당 통역사 우선순위와 무결성 검사, 숫자·단위·부정·예외 대조, 필요시 역번역, 교정과 승인을 적용한다. 자동 검사는 발화 자체의 의미를 복구할 수 없다. 한국어 이름, 금액, 날짜, 부정어는 원음과 대조해야 한다.

## 재현

Linux x86-64, Node 24, Python 3.11 이상을 사용한다. 빈 작업 디렉터리를 저장소 밖에 준비한다. 모델과 음성을 미리 받는 단계만 인터넷이 필요하다. [FLEURS](https://huggingface.co/datasets/google/fleurs) 데이터의 리비전이 달라져 표본이 바뀌면 보고서가 거부된다. 재생성할 때 이 검사를 끄지 않는다.

```sh
export D="$(mktemp -d)"
python -m pip install pyarrow==25.0.1 faster-whisper==1.2.1
python scripts/tinyasr/stage.py "$D"
python scripts/tinyasr/sample.py "$D"
python scripts/tinyasr/opus.py "$D/packs"
git clone https://github.com/dkaraush/tinyasr "$D/src"
git -C "$D/src" checkout --detach 82df8aaa266baacd80f54f80459028dd24e55b31
rustc --crate-type cdylib --crate-name tinyasr --edition 2024 \
  --cfg 'feature="std"' --cfg 'feature="c-api"' -C target-cpu=native \
  -C opt-level=3 -C panic=abort "$D/src/src/lib.rs" -o "$D/libtinyasr.so"
python scripts/tinyasr/native.py "$D" ko extra en ja zh vi
# Base 폴더에는 scripts/audience/speech.py의 Systran 핀 4개를 둔다.
python scripts/tinyasr/base.py "$D" ../base ko en ja zh vi
node scripts/tinyasr/report.mjs "$D" native
# 동일 음성을 브라우저의 WASM 바인딩으로 따로 측정할 수 있다.
node scripts/tinyasr/wasm.mjs "$D" ko extra en ja zh vi
node scripts/tinyasr/report.mjs "$D" wasm
```

Base를 설치하지 않은 경우에만 보고서 실행 시 ASR_SKIP_BASE=1을 지정한다. 음성 평가기는 녹음 파일을 실시간 재생하지 않고 한 파일씩 빠르게 입력한다. Rust C API는 추정 시계, WASM은 실제 단조 시계를 사용하므로 내부 재인식 시점과 출력이 다를 수 있다. 모두 탐색 폭 1을 사용한다. 파일 단위의 처리 시간은 발화 후 지연과 구분한다.

```sh
npm ci
npx playwright install chromium
npm run build
export ASAD_MODEL_ROOT="$D/packs" ASAD_TINY_ROOT="$D"
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3152 &
WEB=$!
# 서버 시작을 확인한 뒤 실행
node scripts/audience/voice-ab.mjs http://127.0.0.1:3152 tinyasr 12 "$D/browser" > "$D/normal.jsonl"
kill "$WEB"
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3153 &
WEB=$!
# 서버 시작을 확인한 뒤 실행
ASAD_AB_LOAD=2 node scripts/audience/voice-ab.mjs http://127.0.0.1:3153 tinyasr 12 "$D/browser" > "$D/load.jsonl"
kill "$WEB"
node scripts/tinyasr/latency.mjs "$D" "$D/normal.jsonl" "$D/load.jsonl"
```

미리 번역 실험을 재현하려면 두 번의 voice-ab 실행에 모두 ASAD_AB_PREVIEW=1을 지정한다. 성능 시험은 공개 음성을 Web Audio로 재생한다. 발표자와 청중은 서로 다른 Chromium 컨텍스트다. 모델을 로컬 미러에서 받아 검증한 뒤 시험한다. 기기 OPUS 번역을 사용하며 별도 CPU 번역 서버는 끈다. 마지막 피크 0.012 초과 버퍼부터 구간 종료 요청, 인식 확정, 검토 초안 표시, 시험기의 승인 클릭, 청중 영어 자막 표시를 순서대로 기록한다. 승인 전 청중에게 표시되지 않는지, 표시된 문장이 검토한 문장과 같은지도 확인한다. 시험기의 클릭은 검토자의 판단을 모사하지 않는다. 지연이 짧아도 번역의 적절성을 보장하지 않는다.

승인 전 보류, 누락, 여러 구간이 섞인 경우도 전체 시도 수에 포함한다. 훈련 데이터 중복이나 화자 독립성은 알려져 있지 않다. 이전 단일 WAV 지연과 다른 장치·시간·문장으로 얻은 수치를 직접 비교해 개선율로 해석하지 않는다.

## 2027-01-01 측정 기록

[인식 결과](../benchmarks/audience/tinyasr-asr.json) · [브라우저 시도별 시간](../benchmarks/audience/tinyasr-browser.json) · [미리 번역 실험](../benchmarks/audience/tinyasr-preview.json)

ASAD 기존 한국어 평가의 원본 validation 226건 전체와 입력 ID, 정규화한 전사, WAV SHA-256 중 하나라도 겹치는 파일은 제외했다. FLEURS 한국어 test에서 160개, train에서 340개를 파일 순서대로 추출했다. 서로 다른 녹음 500개, 정규화한 문장 500개, 총 5,308.14초다. 발표 환경에서 새로 녹음한 자료는 아니다. ASAD가 이 표본으로 모델을 학습하거나 보정하지 않았으며 모델 제공사의 학습 목록과는 대조할 수 없었다. 4개 추가 언어는 각 validation에서 110행을 건너뛰고 20개씩 뽑았다. 원음 길이는 2~14초다.

공백·문장부호·대소문자 차이를 제외한 문자 단위 편집거리의 합을 참조 문자 수의 합으로 나눴다. 누락도 채점한다. 한국어 전체에서 19,796자 중 편집거리 합계는 1,017자(5.14%)다. 정규화 후 238개가 완전히 일치했다. test 단독은 5.81%, train 단독은 4.81%다. 각 언어의 **동일 음성**을 모델별로 비교한 결과는 다음과 같다.

| 입력 | 건수 | TinyASR Rust | Whisper Base int8 |
| --- | ---: | ---: | ---: |
| 한국어 test 앞부분 | 32 | 2.78% | 11.76% |
| 영어 | 20 | 5.37% | 6.99% |
| 일본어 | 20 | 11.26% | 23.17% |
| 중국어 간체 | 20 | 11.13% | 35.39% |
| 베트남어 | 20 | 3.61% | 36.34% |

이 표는 음성 인식 오류율이다. 번역 평가나 언어별 품질 보증에는 표본이 부족하다. 공유 Linux x86-64 CPU에서 Rust 1.101.0으로 컴파일한 TinyASR와 faster-whisper 1.2.1 Base를 실행했다. 한국어는 각 분할의 처음 120개와 나머지 40~60개씩을 따로 처리한 후 해시와 순서를 검사하고 병합했다. 추론과 로컬 검사가 일부 겹쳤다. 처리 시간은 기기 간 성능 비교에 사용하지 않는다. 실제 웹 바인딩도 Node에서 각 언어의 첫 두 파일로 별도 실행했다.


### 청중 자막 지연

한국어 test 표본에서 8초 이하인 처음 12건을 고정했다. 매번 같은 순서로 재생했고 파일을 바꾸거나 결과에 따라 보충하지 않았다. Chromium 158.0.8127.0, 가상 CPU 9개로 보고된 공유 환경이다. 추가 부하는 계산 전용 Node 워커 2개다. 로컬 자동 검사도 일부 겹쳤고 실행 순서를 무작위화하지 않았다. 추가 부하 없음도 완전히 유휴 상태를 뜻하지 않는다. 화자나 동시 청중 수를 늘리는 시험은 아니다.

먼저 미리 번역을 켠 상태로 실행했다. 12회씩 시도해 부하별 6회씩 도착 시간을 확인했고 2초 이내 도착은 각각 0건이었다. 도착 p50은 추가 부하가 없을 때 6,180 ms, 부하가 있을 때 7,216 ms였다. 실제 도착한 12건 모두 정방향 번역을 두 번 실행했다. 이 결과를 반영해 기본값을 끄고 같은 음성으로 다시 확인했다. 이 두 차례 실행에 쓰인 문장은 서로 독립이 아니다.

| 미리 번역 끔 | 추가 부하 없음 | CPU 워커 2개 추가 |
| --- | ---: | ---: |
| 시도 / 유효 도착 / 판정 불가 | 12 / 6 / 6 | 12 / 6 / 6 |
| 2초 안에 도착 / 전체 | 0 / 12 | 0 / 12 |
| 발화 끝 → 구간 종료 요청 p50 | 481.5 ms | 438.5 ms |
| 발화 끝 → 인식 확정 p50 | 4,757 ms | 4,345.5 ms |
| 인식 확정 → 검토 초안 p50 | 1,917 ms | 1,565 ms |
| 발화 끝 → 검토 초안 p50 | 6,265 ms | 5,822 ms |
| 승인 클릭 시작 → 도착 p50 | 287 ms | 144 ms |
| 발화 끝 → 도착 p50 | 7,753 ms | 6,851.5 ms |
| 발화 끝 → 도착 p95 | 11,946 ms | 8,573 ms |

기본 설정에서 도착을 확인한 12건은 모두 정방향 번역을 한 번 실행했다. 각 조건의 유효 표본 6건은 같은 파일이다. 나머지는 구간 종료 뒤에도 0.012 초과 소리가 검출되거나 기준 피크가 없는 등 마지막 발화와 대응시키기 어려워 시험기가 송출하지 않았다. 판정 불가는 인식 실패나 번역 보류와 구분한다. 중앙값은 각각 계산했으므로 서로 더할 수 없다. 기본 설정의 부하 시험 시점에는 다른 자동 검사가 종료되어 시스템 전체의 부하는 같지 않았다. 인식 확정 시점부터 2초 예산을 넘겼으며 중복 번역 감소에 따른 종단 지연 단축이나 부하 효과는 입증되지 않았다.

실제 사람의 승인 지연, 휴대폰 실기기, 실제 이어폰 출력, 현장 음향, 원격 청중망, 동시 다중 발표, 번역 의미 정확도는 이 측정에 포함되지 않았다. [기존 field5k](../benchmarks/audience/field5k.json)와 평가 조건이 다르다.
