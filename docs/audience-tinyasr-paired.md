# TinyASR 지연 실험과 재현 안내

## 현장 진단

진행자 화면에서 **기기 성능 진단 → 진단 켜기**를 선택하고 TinyASR 팩을 준비한다. 발표 후 **결과 새로고침**이나 **JSON 내보내기**로 확인한다. 꺼도 이미 집계한 값은 초기화하거나 페이지를 닫기 전까지 남는다. 원문, 번역문, 녹음, 방 식별자, 절대 시각, 기기 이름은 진단에 넣지 않는다. 서버에 진단 결과를 전송하지 않는다. 모바일 브라우저가 다운로드를 제한하면 화면에서 값을 읽는다.

모든 실험은 처음에 꺼져 있다. 음성팩을 준비하고 공유하기 전 한 가지씩 선택한다. 매 문장의 원문과 번역을 대조하고 승인한다. 진단만 켜도 최적화는 켜지지 않는다.

- 저부하 모드는 공식 WASM 세션의 다섯 번째 인자를 1로 준다. beam은 양쪽 모두 1이다. [공식 코드](https://github.com/dkaraush/tinyasr/blob/82df8aaa266baacd80f54f80459028dd24e55b31/src/session.rs)의 주기적 재인식 간격, 휴지 중 종료 판정 횟수와 연산 예산이 달라진다. finish가 남은 구간을 다시 디코딩할 수 있다. [공개 C API](https://github.com/dkaraush/tinyasr/blob/82df8aaa266baacd80f54f80459028dd24e55b31/include/tinyasr.h)에 내부 캐시나 확정 토큰을 주입해 마지막 처리를 생략하는 함수는 없다. 기존 commit 및 replace 처리를 유지한다.
- 종료 대기 단축은 1초 이상 유성이고 바닥 소음이 0.0008 미만이며 현재 RMS가 0.00045 미만일 때 400ms, 그 밖에는 500ms다. 짧은 휴지 뒤의 부정어나 예외가 잘릴 수 있다. 기본 경계는 바뀌지 않는다.
- 직전 번역 재사용은 일반 한국어 발표, 로컬 OPUS 영어 단일 채널, 매 문장 검토, 변경 없이 승인한 초안, 완전 일치한 확정문에 한정한다. 교정, 보류·삭제, 채널 변경, 숫자나 위험 표지, 용어, 원고, 통역사, 보조 채널, 미리 번역 실험과 함께 쓰지 않는다. 재사용해도 무결성 검사, 필요한 역번역 및 새 티켓 승인을 거친다. 같은 세션에서만 유지한다.
- 기존 미리 번역은 300ms간 멈춘 첫 가설에 최대 한 번 시도한다. 뒷부분이 추가되거나 문장부호만 달라져도 이전 결과를 폐기한다. [기존 기록](../benchmarks/audience/tinyasr-preview.json)에서 송출된 12개 모두 두 번 계산했다. 당시 기록만으로 취소와 검사 실패의 비중은 알 수 없다. 이번에는 시작·폐기·적중을 구분한다. 의미 단위 추측 송출이나 부정·조건 분할은 도입하지 않았다. OPUS 팩은 이미 준비 시 예문으로 워밍업하고 워커를 재사용한다. 언어별 정방향은 병렬이며 위험 문장의 역번역과 보조 번역도 병렬이다. 앞 문장의 승인 대기는 후속 문장의 순서와 교정에 영향을 주므로 유지한다.

## 측정값 읽기

카운트·합계·최댓값은 활성화한 기간 전체, 분위수는 항목별 최근 512회다. p50은 중앙값이고 나머지는 올림 순위다. 시간 단위는 ms다.

| 항목 | 경계와 단위 |
|---|---|
| prepare, captureStart, frameGap | 음성팩 다운로드·무결성·초기화, 캡처 시작 요청부터 첫 PCM까지, 연속 프레임 간격 |
| resample, preprocess, vad, endpoint | 리샘플러 한 번, PCM 변환과 RMS, 외부 VAD, 종료 전 무성 오디오 길이 |
| workerQueue, queueDepth | 시계 원점을 맞춘 워커 수신 대기와 미응답 메시지 수 |
| stream, finalDecode, echo, finishRoundTrip | push 처리, finish 처리, 반향 전처리, 종료 메시지부터 ACK까지. 내부 재디코딩은 호출 비용에 포함 |
| streamRtf, wasmBytes | push 합계 / 처리한 오디오 시간, WASM 선형 메모리 크기. 전체 기기 메모리나 발열은 별도 |
| translateWait, forward, safety, reverse | 승인 적체 포함 대기, 전체 정방향 단계, 검사 단계, 실제 역번역. 검사에 역번역이 포함되므로 합산 금지 |
| reviewRender, reviewWait, approve, publishRoundTrip | 초안 생성부터 React 효과 실행, 검토 대기, 결정 처리, 송출 요청 왕복. 사람의 검토와 시험 클릭은 별도 |
| previewStarted, previewDiscarded, previewReused, repeatReused, rejected, reset | 가설 처리, 반복 재사용, 거절, 짧은 구간 초기화 횟수. reset 값은 무성 길이 |

## 독립 평가

[사전 계획](../benchmarks/audience/tinyasr-plan.json)과 [목록 해시](../benchmarks/audience/tinyasr-inputs.json)를 참조한다. 공개 [Google FLEURS](https://huggingface.co/datasets/google/fleurs) CC BY 4.0의 실제 낭독과 [TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) Apache 2.0을 사용했다. 데이터 제공자의 학습 중복 및 화자 독립성은 알 수 없다. 기존 평가와 같은 언어 안에서 ID, WAV 해시, 정규화 전사문 중 어느 하나라도 같으면 제외한다. 서로 다른 언어에서 같은 내용의 번역 문장이 나올 수 있다. 중복 건수는 기준별로 겹치며 더할 수 없다.

기존 설명서의 저장소 밖 임시 디렉터리 D와 Node 24, Python 3.12, pyarrow 25.0.1을 사용한다.

```sh
python scripts/tinyasr/stage.py "$D"
python scripts/tinyasr/sample.py "$D"
python scripts/tinyasr/holdout.py "$D"
for lang in ko en zh ja vi
do
  node scripts/tinyasr/paired.mjs "$D" new-$lang > "$D/new-$lang.jsonl"
done
node scripts/tinyasr/aggregate.mjs "$D"/new-*.jsonl
node --test scripts/tinyasr/endpoint.test.mjs
```

CI에서는 신규 음성 100건씩을 다시 25건 단위 네 프로세스로 나눠 동일 평가만 수행한다. 전사문이 없는 수치만 합쳐 해시, 순서, 중복, 누락을 검사한다. 처리 시간은 동시 인식 부하가 포함된 파일 단위 비용이다. CER과 WER은 각각 전체 편집거리 / 전체 참조 길이이며 WER은 Intl.Segmenter 기준이다. 공백이 제거된 이전 평가의 WER은 산출하지 않는다. digits는 숫자열 완전 일치, nameMarker는 한정된 지명 목록의 문자열 유지, negMarker와 conditionMarker는 한국어 표지 존재 여부다. 사람의 의미 판정이나 환각률을 대신할 수 없다.

[추가 6개 언어](../benchmarks/audience/tinyasr-extra.json)는 exploratory.py에 ru, mn, hi, id, th, uz 중 하나를 지정하고 paired.mjs에 같은 코드를 준다. 각 test의 첫 20건이며 언어 내 중복을 제거한 탐색 자료다. 정식 지원 언어 선택지는 그대로다.

[설정 비교](../benchmarks/audience/tinyasr-ablation.json)는 기존 한국어 앞 5개에 대해 아래 명령으로 실행했다. 빠른 입력으로 측정한 파일 전체 처리 비용이며 실시간 도착 수치와 구분한다. 순서는 홀수마다 반전하며, 데이터 준비 작업이 같은 머신에서 동작해 절대 지연 비교에는 한계가 있다. 일반 모드 이외 설정은 어느 것도 이 결과로 기본 채택하지 않았다.

```sh
node scripts/tinyasr/paired.mjs "$D" ko 0 5 normal,low,simd,warm,reuse,batch > "$D/explore.jsonl"
node scripts/tinyasr/aggregate.mjs "$D/explore.jsonl"
```

## 청중 도착

기준 46e6c91과 후보를 별도 디렉터리에서 빌드하고 127.0.0.1의 3111, 3112 포트에서 실행한다. 브라우저 시험 환경에서는 다른 평가와 CI를 동시에 수행하지 않는다. OPUS와 TinyASR 파일은 기존 설명서대로 미리 준비한다.

```sh
export ASAD_TINY_ROOT="$D" ASAD_MODEL_ROOT="$D/packs"
export ASAD_AB_CANDIDATE=http://127.0.0.1:3112
ASAD_AB_FIRST=0 ASAD_AB_LOAD=0 node scripts/audience/voice-ab.mjs http://127.0.0.1:3111 tinyasr 10 "$D/new-ko"
```

시작 인덱스를 0부터 90까지 10씩 올린다. 추가 계산 워커는 0, 2, 4개다. 각 쌍은 동일 호스트에서 재생하며 순서를 교차한다. 후보는 진단과 저부하 옵션을 켠다. ASAD_AB_SCENARIO로 quiet, echo, noise, network, fanout, continuous, adaptive를 지정할 수 있다. 각각 진폭 6%, 200ms 반향, 약 10dB 백색잡음, 조회 지연과 4번째 조회 중단 시도, 4명 중 마지막 도착, 인접한 파일 연결, 저부하 대신 종료 대기 단축이다.

기준 시각은 재생 예약 시각에 깨끗한 음원의 마지막 유효 에너지 프레임 종료를 더한 값이다. 사람이 표시한 실제 발화 종료와 다를 수 있다. 함께 기록한 기존 피크 시각과 구분한다. 첫 DOM 변경까지 자동 클릭, 재생 파일 끝 확인 및 마이크 정리도 포함한다. 화면의 실제 픽셀 점등과 원격망 지연은 측정하지 않는다. CPU는 Chromium 프로세스 누적 시간 변화량을 벽시계 시간으로 나눈 값으로 100%를 넘을 수 있다. RSS는 종료 시점의 프로세스 합계로 공유 메모리 중복 가능성이 있다. 송출 성공 건에 대해서만 도착 분위수를 구하고, 시간 내 도착률의 분모는 보류와 판정 불가를 포함한 전체 시도 수다.
