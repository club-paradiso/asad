# ASAD 청중 모드 현장 운영과 검증

[기존 사용법](audience.md) · [문장 선정 기록](../benchmarks/audience/freeze.json) · [자동 평가 결과](../benchmarks/audience/scores.json)

## 행사 전

1. 독립 진행 화면 `/audience/host`에서 한국어를 선택한다. **한국어 기기 음성 인식 준비**를 누르고 Whisper 검사를 마친다. 켜짐 표시를 확인한다. 로컬 인식에 실패하면 마이크를 끄고 글로 전환한다. 기본 브라우저 인식은 외부로 음성을 보낼 수 있다.
2. 번역 언어를 정한다. 한영 번역팩은 양방향이다. 로컬 M2M-100은 컴퓨터에서 별도로 시작한 뒤 원하는 언어에 직접 추가하거나 기기 번역이 실패했을 때만 다시 번역하도록 연결한다. 기본값은 꺼짐이다. 검사가 번역을 거부할 수도 있다. 각 엔진의 제한 시간은 15초다.
3. **통역사 직접 입력으로 추가**로 기기 번역을 지원하지 않는 언어를 맡길 수 있다. 한 진행 화면에서 언어별 담당자가 교정하거나 입력한다. 사람이 담당하는 언어가 하나라도 있으면 모든 언어를 함께 확인하고 승인한다. 독립 통역사 기기나 별도 오디오 송출은 지원하지 않는다.
4. 조직 이름을 쓰고 **불러오기**를 누른 뒤 검수한 표현만 저장한다. 브라우저의 같은 출처에서 조직, 원문 언어, 번역 언어와 그 순서가 일치할 때만 불러온다. 최대 100개다. 직접 삭제할 수 있다. 기기를 공유하면 다른 사용자에게 보일 수 있다. 비공개 내용과 개인 이름은 저장하지 않는다.
5. **발표 원고**에 아래 형식으로 250줄까지 붙여 넣는다. 열 순서는 화면에 표시된다. 빈칸 번역 후 직접 검수하고 적용한다. 청중 언어를 바꾸면 원고와 조직 선택을 다시 확인한다. 완전히 일치하는 원고를 우선하고, 조직 표현과 실시간 번역 순으로 처리한다. 약간의 공백과 문장 끝 기호를 정규화하고 4줄까지 이어서 비교한다. 건너뛰기와 반복, 즉흥 발언 뒤의 원고 복귀가 가능하다. 일부만 일치한 표현은 검토할 때만 제안한다.

```text
환영합니다 | Welcome.
동문 앞에서 만나요 | Meet by the east gate.
```

## 행사 중

- 기본 선택 검토는 숫자와 일부 한국어·영어 위험 표현, 번역 실패에 적용한다. 전 문장 검토를 켜면 확인 전에는 공유하지 않는다. 검토 중 숫자 표기가 다르면 번역을 수정하거나 값과 단위 대조를 표시한다. 이 표시는 번역을 수정하면 해제된다. 단어로 쓴 수, 단위 변환, 부정, 대상이 뒤바뀐 수치는 사람이 확인해야 한다.
- 예를 들어 15시 정문 안내를 고정한 뒤 15시 30분 동문으로 바꿔 **정정 승인**을 누른다. 한국어 원문에서 가져오거나 직접 입력할 수 있다. 모호한 시간에는 오전·오후를 직접 확인한다. 금액, 날짜, 층, 창구 번호, 촬영 금지도 검토한다. 고정판은 현재 값, 직전 값과 회차를 표시한다. 기기 음성이 있고 낭독을 켠 경우 정정도 읽어 준다. 안내판과 확인 질문은 한국어, 영어, 일본어, 중국어, 베트남어, 프랑스어, 스페인어로 제공하고 나머지는 영어로 대체한다.
- 정정할 때 이해도 질문을 켜면 해당 회차를 연 탭에서 최신 안내, 이전 안내, 모름, 미응답을 집계한다. 한 탭에서 답을 바꾸면 마지막 응답만 센다. 새로고침은 새 탭으로 집계될 수 있다. 집계는 참석자 수와 다를 수 있다. 정정하면 집계가 초기화된다.
- 질문에서 **이 질문자와 1:1 통역**을 열고 Counter에서 만든 새 대화 코드를 넣는다. 마지막 질문을 보낸 탭의 해당 언어 화면에서만 초대를 확인한다. 다른 질문을 보내거나 언어를 바꾸면 이전 초대를 놓칠 수 있다. 질문을 닫으면 초대가 제거된다. 이미 전달한 코드는 Counter에서 따로 종료한다. Counter 엔진 선택과 비용 조건은 별도다.

## 인터넷 없는 행사장

기기에서 미리 모델과 브라우저 자산을 준비한다. 같은 무선망의 기기 간 통신을 허용한 격리 환경에서만 아래 예를 쓴다. 로컬 런처는 Next 전체를 모든 인터페이스에 연다. 다른 망과 외부 포트 공유를 끄고 비밀 키가 없는 전용 설정을 쓴다. HTTP 구간의 질문과 자막은 암호화되지 않는다. 공개 가능한 테스트 문구만 사용한다.

```sh
npm ci
npm run build
node --import tsx scripts/audience/lan.mjs 192.168.10.5 3100
```

예시 주소를 진행 컴퓨터의 실제 사설 IPv4로 바꾼다. 진행자는 같은 컴퓨터에서 http://127.0.0.1:3100/audience/host 를 연다. 청중은 사설 IP가 포함된 QR로 참가한다. 행사 전에 같은 주소와 브라우저 프로필로 준비한다. Redis는 런처에서 꺼진다. 서버를 다시 시작하면 방이 사라진다. 외부 인터넷을 끊은 후 시험 발화, 번역, 낭독, 질문, 재접속을 확인한다. 휴대폰의 로컬 음성이 없으면 글로 확인한다.

### 별도 컴퓨터 번역 엔진

Python 3.11 이상을 쓴다. [M2M-100 CT2 int8](https://huggingface.co/jncraton/m2m100_418M-ct2-int8/tree/7c1b2620a4e58dacecbd8bf89cfd6da7eb9eb7b0)의 model.bin, sentencepiece.bpe.model, shared_vocabulary.json, config.json을 같은 폴더에 둔다. 시작 시 네 파일의 해시를 확인한다.

```sh
python -m pip install ctranslate2==4.9.5 sentencepiece==0.2.3
export ASAD_FIELD_TOKEN="$(openssl rand -hex 24)"
python scripts/audience/engine.py ../eval/m2m &
engine=$!
node --import tsx scripts/audience/lan.mjs 192.168.10.5 3100
kill "$engine"
unset ASAD_FIELD_TOKEN
```

엔진은 127.0.0.1에만 바인딩한다. Next와 Python이 같은 환경 변수를 상속해야 한다. 브라우저에서 동작하는 키에 넣지 않는다. 호스팅 환경에서는 엔진을 설정하지 않는다. 로컬 API는 네트워크 접근 제어를 대체하지 않는다.

## 신규 번역 평가

[FLORES-200](https://github.com/facebookresearch/flores/blob/main/flores200/README.md) devtest 한국어→영어 1,012쌍에서 첫 1,000개 고유쌍을 추론 전에 고정했다. 당시 src, scripts, benchmarks의 8 MB 미만 추적 파일에 원문 전체가 그대로 포함된 경우를 제외했다. 일치한 항목은 없었다. 모델 사전 학습 포함 여부는 알 수 없다. 일반 문장으로 구성되어 있고 ASR, 발표 도메인, 사람의 이해도는 평가하지 않는다.

두 모델에 같은 1,000문장을 입력했다. 이중으로 집계하지 않는다. OPUS는 브라우저와 같은 리비전의 q8 가중치로 Node CPU에서 실행했다. M2M-100은 CTranslate2 int8 CPU에서 16문장씩 번역했다. 두 결과를 실제 자막 검사 함수에 재생했다. 기준 번역은 점수 계산에만 썼다. 빈 응답도 전체 점수에 남겼다. 자동 점수는 백분율이 아니다.

| 경로 | 번역 초안 수 | BLEU | chrF++ |
|---|---:|---:|---:|
| OPUS 원출력 | 1,000 | 18.509 | 45.494 |
| M2M-100 원출력 | 1,000 | 20.017 | 47.454 |
| 검사 후 OPUS | 830 | 14.869 | 38.911 |
| 검사 후 M2M-100 | 899 | 17.600 | 43.087 |
| OPUS 검사 후 실패 시 M2M-100 | 917 | 17.066 | 42.575 |

혼합 경로는 OPUS에서 보류된 170건 중 87건을 추가로 처리했다. 남은 83건에는 직접 입력이 필요하다. 검사 후 M2M-100 단독보다 처리 수는 18건 많고 두 자동 점수는 낮았다. 시스템이 선택한 초안과 실제 승인된 자막은 다르다.

사후 진단으로 원문과 기준 번역의 아라비아 숫자 묶음이 동일한 132쌍을 따로 보았다. 혼합 경로에서 일치 94건, 표기 차이 15건, 보류 23건이었다. 숫자를 단어로 나타낸 경우에도 달라질 수 있고, 값이 같아도 단위나 대상이 틀릴 수 있다. 검토 화면에 숫자 차이 확인을 추가했으며 이 변경은 모델 출력과 평가 점수에 영향을 주지 않는다. 99% 수치 정확도, 의미 전달 95%, 위험 오역 0건은 입증되지 않았다.

### 재현 순서

[데이터 압축 파일](https://dl.fbaipublicfiles.com/nllb/flores200_dataset.tar.gz)의 SHA-256은 `b8b0b76783024b85797e5cc75064eb83fc5288b41e9654dabc7be6ae944011f6`이다. ../eval 아래에 압축을 풀고 [모델 명세](../src/providers/offline/models.json)의 translation 파일을 ../packs/저장소/리비전 아래에 준비한다. 빈 결과 폴더에서 한 번 실행한다. 재실행 전에는 기존 출력을 다른 곳에 보존한다.

```sh
python -m pip install sacrebleu==2.6.0
python scripts/audience/holdout.py ../eval
cmp ../eval/freeze.json benchmarks/audience/freeze.json
pack=../packs/Xenova/opus-mt-ko-en/d9fa1ac6008242100fecb4fff9b0a5917a1be81f
for part in 0 1 2
do
  node scripts/audience/opus.mjs "$pack" ../eval/src "../eval/opus$part" "$part" 3
done
python scripts/audience/engine.py ../eval/m2m ../eval/src ../eval/results-m2m
node --import tsx scripts/audience/replay.mjs ../eval
python scripts/audience/score.py ../eval
python scripts/audience/pilot.py blind ../eval
```

원 실행은 OPUS를 세 프로세스로 나누고 M2M-100을 512행과 488행으로 나눴다. M2M-100은 첫 160행에 CPU 스레드 3개, 이후 1개를 사용했다. 재현 명령은 1개다. 환경과 양자화 연산에 따라 해시가 달라질 수 있다. 원문, 기준 번역, 개별 모델 출력, 가중치, 채점용 CSV는 저장소에 올리지 않는다.

## 현장 검증 절차

무료 평가자가 두 명 참여할 때 blind.csv 복사본을 독립적으로 검수한다. private-key.json은 평가자가 보지 않도록 분리한다. meaning_ok는 의미와 행동 지시가 유지된 경우에만 1, critical_error는 잘못된 시간·금액·장소·행동을 유발할 때 1로 쓴다. 공란은 의미 전달에 실패한 것으로 기록한다. review-a.csv와 review-b.csv를 넣고 `python scripts/audience/pilot.py score ../eval`로 집계한다. 두 평가자가 모두 승인해야 통과로 세고 의견이 다른 문항은 원문과 함께 다시 본다.

현장 비교에서는 사전 동의를 받은 참가자와 실제 휴대폰 50대를 준비한다. 두 시스템에서 같은 무료 조건과 동일한 마이크, 원고, 소음, 네트워크를 쓴다. 두 조가 시스템 순서를 서로 바꾸고 동등한 난이도의 서로 다른 원고를 읽는다. 정정 후 참가자가 선택한 장소·시간, 질문 수, 미응답, 이탈, 기기별 끊김과 복귀, 120분 연속 동작을 기록한다. 발화가 끝난 시점부터 처음 올바른 번역이 표시될 때까지를 측정하고 진행자 승인 대기도 함께 기록한다. 미표시 비율과 지연 중앙값·95백분위수를 함께 보고한다. 현재 현장 참가자 평가와 경쟁 서비스 직접 비교 결과는 없다.

## 자동 회귀와 한계

빌드 후 로컬 서버를 3100 포트로 시작한다. 별도 셸에서 아래 명령을 실행한다. 브라우저 회귀는 Playwright Chromium과 WebKit을 사용한다. field.mjs에서 실제 M2M-100 검사까지 실행하려면 앞의 토큰을 설정한 상태로 별도 Python 서버도 켠다.

```sh
npm run lint
npm run typecheck
npm test -- --maxWorkers=3 --testTimeout=15000
node --import tsx scripts/audience/guard.mjs
node --conditions=react-server --import tsx scripts/audience/soak.mjs
npm run soak -- --minutes 120
npm run soak:two-lane -- --minutes 120
node scripts/e2e-audience.mjs http://127.0.0.1:3100 chromium
node scripts/e2e-audience.mjs http://127.0.0.1:3100 webkit
node scripts/audience/field.mjs http://127.0.0.1:3100 chromium
node scripts/audience/field.mjs http://127.0.0.1:3100 webkit
node scripts/load-audience.mjs http://127.0.0.1:3100
node scripts/audience/crowd.mjs http://127.0.0.1:3100
```

실제 음성팩 검사는 모델 명세의 speech와 translation, [영한팩](../src/features/earbud/en-ko.json)을 같은 형식으로 ../packs에 둔다. 로컬 테스트 서버와 시험 스크립트에 모두 `ASAD_LAN_ORIGIN=http://127.0.0.2:3100`을 지정하고 두 루프백 주소 모두에서 서버에 연결되도록 한다.

```sh
ASAD_SPEECH_TEST=1 ASAD_MODEL_ROOT="$PWD/../packs" node scripts/e2e-audience-opus.mjs http://127.0.0.1:3100
```

| 측정 구간 | 관측값 | 범위 |
|---|---|---|
| OPUS 추론만 | 중앙값 1,523 ms, p95 3,241 ms | 1,000행, CPU 동시 작업 중 |
| 이미 번역된 자막의 POST 시작부터 DOM 갱신 | 중앙값 975 ms, p95 1,899 ms, 최대 2,102 ms | Chromium 독립 컨텍스트 50개 × 10회, 500건 모두 도달 |
| 확인 문항 집계 | 최신 30, 과거 7, 모름 5, 미응답 8 | 자동 입력한 탭 50개, 정답률 추정에 쓸 수 없음 |
| 동시 HTTP 조회 | 중앙값 485.9 ms, p95 1,065.4 ms | 로컬 100개 × 12회, 미리 만든 8개 번역 언어 |
| 음성 재생부터 영문 표시 | 첫 실행 13,894 ms | 한국어 WAV 가상 마이크, Whisper tiny, 양방향 OPUS, 자동화한 검토 클릭, 두 루프백 주소 |
| 시간이 흐를 때 방 동작 | 1,201건 발행, 60건 정정, 257,200회 조회 | 가상 120분, 최근 24개 유지, 중복·역순 갱신 및 만료 확인 |
| Live 단일·이중 통역 경로 | 7/7, 11/11 | 각각 가상 120분 |
| 금액 바꾸기 오류 주입 | 올바른 문구 1,000건 수락, 1원 차이 1,000건 차단 | 한 가지 형식의 합성 단위 시험, 번역 평가와 분리 |

같은 순간 50명이 응답하면 이전 로컬 구현에서 6건만 저장되던 현상을 재현했다. 로컬 처리 중 읽은 값을 저장하기 전까지 제어권을 넘기지 않도록 수정했다. 재시험에서 동시 50건, 중복 50건, 자막 한 건을 같이 처리해 정상 집계를 확인했다. 원격 Redis의 부하 한계는 별도다.

WebKit 기존 Live 회귀는 병렬 부하에서 한 차례 시간 초과 후 같은 조건의 검사 코드를 다시 실행해 통과했다. 인터넷 차단 시험은 모델 준비 후 Playwright에서 외부 요청을 막고 모델 미러를 종료했다. 물리적인 망 분리, 실기기 재생 품질, 실시간 2시간 내구성, 현장 음성 지연 중앙값 2초 미만은 별도 확인이 필요하다.
