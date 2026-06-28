# TraceIt 엔진 사양서 (TraceIt Engine Specification)

본 문서는 TraceIt 퍼즐 엔진의 클라이언트-서버 간 무결성 동기화 패킷 정책, 보간 및 롤백 규칙, 그리고 개발자 및 사용자 편의성 정책을 정의합니다.

---

## 1. 패킷 정책 (Packet Policy)

클라이언트의 모든 드래그 행동은 서버 검증을 위해 `SimulationPacket` 단위로 패킹되어 실시간 전송됩니다. 마우스가 너무 빠르게 이동하여 발생하는 패킷 유실 및 대기 시간 초과를 완화하기 위해 **세션 기반 분할 전송 아키텍처**를 채택하고 있습니다.

### 1.1 `SimulationPacket` 스냅샷 구조
```typescript
interface SimulationPacket {
  quotient: number;          // 게임 시작 시간 기준의 시간 팩터 (100ms 단위)
  startCell: number;         // 드래그가 시작된 셀 인덱스
  colorId: number;           // 활성화된 타겟 색상 ID
  dragSessionId: number;     // 드래그 시작 시점(MouseDown/TouchStart)에 생성되는 고유 세션 ID
  moves: Array<{
    delta: number;           // 이전 셀 입력 후 누적된 미세 좌표 델타 값
    direction: number;       // 이동 방향 (0: 상, 1: 하, 2: 좌, 3: 우)
  }>;
}
```

### 1.2 드래그 세션 식별자 (`dragSessionId`)
* **역할**: 마우스 클릭(혹은 첫 터치)부터 마우스를 뗄 때까지 생성되는 패킷들을 하나의 **원자적 드래그 세션**으로 그룹핑합니다.
* **필요성**: 미세 이동 거리 합산값(`delta`)이 `255`를 초과할 경우 UI 스레드 차단 방지를 위해 패킷을 분할하여 발송합니다. 이로 인해 하나의 드래그 행위가 여러 개의 패킷으로 파편화되는데, `dragSessionId`가 있어야 서버 검증 엔진이 파편화된 패킷들을 동일한 임시 세션으로 묶어 상태 붕괴 없이 순차 계산할 수 있습니다.
* **원자성 및 취소(Rollback) 처리**: 사용자가 드래그를 중도 취소(Rollback)하면, 클라이언트 단에서 해당 `dragSessionId`의 시작 인덱스 이후에 쌓인 모든 패킷들을 패킷 로그(`packetLog`)에서 `slice`하여 완전히 제외시킵니다. 이로 인해 서버 리플레이 및 시뮬레이션 시 무효한 드래그 전이가 전송되는 것을 방지합니다.

### 1.3 패킷 라이프사이클 예시 (Packet Lifecycle Examples)

하나의 완성된 드래그 액션 세션이 생성하는 일반적인 패킷 시퀀스 모델입니다.

```json
// 1. 드래그 시작 패킷 (startDraw 호출 단계)
{
  "quotient": 12,
  "startCell": 4,
  "colorId": 2,
  "dragSessionId": 45,
  "moves": []
}

// 2. 중간 분할 이동 패킷 (moveDraw 호출 단계 - delta 누적 임계치 255 초과 시 자동 분할 생성)
{
  "quotient": 15,
  "startCell": 8,
  "colorId": 2,
  "dragSessionId": 45,
  "moves": [
    { "delta": 85, "direction": 2 },
    { "delta": 178, "direction": 2 }
  ]
}

// 3. 드래그 완료 및 경로 커밋 패킷 (endDraw 호출 단계)
{
  "quotient": 22,
  "startCell": 6,
  "colorId": 2,
  "dragSessionId": 45,
  "moves": [
    { "delta": 90, "direction": 1 }
  ]
}
```

### 1.4 패킷 흐름 및 상태 천이도 (Packet Flow & State Diagram)

```mermaid
graph TD
    Start[사용자 드래그 개시] --> StartDraw[startDraw 호출]
    StartDraw --> CreateSession[dragSessionId 생성/증가]
    CreateSession --> InitPacket[초기 패킷 생성 moves: []]
    InitPacket --> Dragging{사용자 드래그 중}
    
    Dragging -- 마우스 이동 --> MoveDraw[moveDraw 호출]
    MoveDraw --> CalcDelta{이동 거리 delta > 255?}
    CalcDelta -- Yes --> SplitPacket[신규 패킷 분할 생성 <br> 동일 dragSessionId 공유 및 startCell 업데이트]
    SplitPacket --> ProcessLogic[이동 보간 및 교차 연산]
    CalcDelta -- No --> AppendMove[기존 패킷 moves 배열에 이동 델타 기록]
    AppendMove --> ProcessLogic
    
    ProcessLogic --> IntersectCheck{타 색상 경로와 교차?}
    IntersectCheck -- Yes --> CutPath[processIntersection 실행 <br> 타 색상 선 임시 절단]
    IntersectCheck -- No --> CheckBacktrack{자가 교차 및 백트래킹?}
    CutPath --> CheckBacktrack
    
    CheckBacktrack -- 백트래킹 감지 --> HealPath[originalCommittedPaths 기준으로 <br> 타 색상 선 복원/치유]
    CheckBacktrack -- 정상 전진 --> UpdateDraft[draftPaths 갱신]
    HealPath --> UpdateDraft
    UpdateDraft --> Dragging
    
    Dragging -- 드래그 완료/MouseUp --> EndDraw[endDraw 호출]
    EndDraw --> CommitPaths[draftPaths를 committedPaths로 확정]
    CommitPaths --> End[세션 종료]
```

### 1.5 타임 양자화 및 정밀 패킷 인코딩 정책 (Time Quantization & Packet Encoding)

TraceIt 엔진은 마우스/터치 입력의 절대적인 재현 정확도를 보장하고, 네트워크 대역폭 부담 및 저장 공간을 최소화하기 위해 **하이브리드 타임 양자화(Time Quantization)** 및 **델타 체이닝(Delta Chaining)** 기법을 채택하고 있습니다.

#### 1.5.1 10Hz 몫(Quotient) 및 1kHz 잔차 델타 체인
* **몫 (Quotient)**: 드래그 세션 시작 시간 및 패킷의 기준 시점을 **10Hz 양자화(100ms 단위)**하여 표현합니다. 패킷의 헤더 필드에 해당하는 `quotient` 값에 저장됩니다. (예: `quotient = 38`은 시작 시점으로부터 3.8초 경과를 의미)
* **잔차 델타 (Delta)**: 패킷 내 실시간 이동 궤적을 이루는 `moves` 배열의 각 원소는 **1kHz 양자화(1ms 단위)**된 델타 시간차를 가집니다. 각 `delta` 값은 '절대 시간'이 아니라 **'직전 마우스 이동 이벤트 발생 시점'으로부터 경과한 상대 시간(ms)**을 누적 체인 형식으로 기록합니다.

#### 1.5.2 오버플로우 관리 및 255ms 패킷 강제 분할 (Overflow & Split)
* **1바이트 최적화**: 바이너리 패킹 및 DB 저장을 고려하여 상대 시간 델타(`delta`) 값은 1바이트(Uint8) 데이터 형식을 따르므로, 표현할 수 있는 최대 범위는 **`255ms`**로 제한됩니다.
* **정지 대기 보존**: 마우스를 움직이지 않고 가만히 대기하여 직전 입력 대비 시간 갭이 `255ms`를 초과하게 될 경우, 시스템은 강제로 델타 체인을 끊고 패킷 오버플로우 분기 처리를 수행합니다.
* **동작 흐름**:
  1. `delta > 255` 발생 시 클라이언트 단에서 즉시 기존 패킷 작성을 강제 종료(Close)합니다.
  2. 동일한 `dragSessionId`를 보존한 채로 새로운 `SimulationPacket`을 `packetLog`에 추가(Push)하고, 새로운 패킷 헤더의 `quotient`를 현재 시간에 맞춰 10Hz로 갱신하여 시작 기준 시점을 리셋합니다.
  3. 이 몫/잔차 오차 보정 메커니즘을 통해 서버 검증기 및 재생 엔진은 사용자가 선을 그리다 중간에 몇 초 동안 멈춰 있었는지(아이들 타임)까지 1ms 단위의 정밀도로 무결하게 리플레이 시뮬레이션할 수 있습니다.

## 2. 보간 및 롤백 규칙 (Interpolation & Rollback Rules)

사용자의 물리적 마우스 움직임은 그리드 셀 좌표와 1대1 매핑되지 않을 수 있습니다. 이를 부드럽게 이어주는 보간법과, 실수로 선을 잘못 그렸을 때 원상 복구하는 롤백 정책이 핵심 알고리즘을 이룹니다.

### 2.1 경로 보간 (BFS/A* Interpolation)
* **트리거**: 프레임 레이트 저하 또는 과도한 속도로 인해 마우스가 연속된 셀이 아닌 멀리 떨어진 셀로 점프한 경우 (`!isNormalAdjacent`).
* **동작**: 출발지와 도착지 사이에 장애물(`obstacles`)과 타 색상의 점유 상태를 고려하여 최단 경로 BFS 알고리즘을 구동해 경로를 보간합니다.
* **완성/미완성 경로 타협 정책**:
  * **타 색상 경로가 미완성(Incomplete)인 경우**: 기존에 선을 그리던 경로를 끊고 덮어쓰거나 가로지르는 보간을 허용하는 현행 정책을 유지합니다 (`otherOccupied` 무시 및 관통 허용).
  * **타 색상 경로가 완성(Completed)인 경우**: 사용자의 마우스/터치 입력이 실제로 해당 완료 경로의 특정 셀을 직접 호버/터치(`n === to` 즉, target cell에 직접 도달)하지 않은 상태에서 단순 빠른 드래그 등으로 건너갈 때, 완성된 경로를 임의로 절단(Cross-cut)하지 않도록 완성 경로의 셀들을 차단합니다. BFS 보간 경로 탐색 시 완성 경로를 피해 돌아가는 **우회 보간 우선권**을 부여하며, 우회 경로가 없을 경우 보간 시도가 즉시 거부되어 완결된 선의 무결성을 보호합니다.

### 2.2 자가 교차 및 백트래킹 (Self-Intersection & Backtracking)
* **자가 교차 (Self-Cutting)**: 이미 자신이 그려온 경로의 중간 지점을 밟으면, 밟은 지점 이후의 경로는 즉시 소멸합니다 (`draftPath.slice(0, targetIndex + 1)`).
* **타 경로 절단 (Cross-Cutting)**: 다른 색상의 노선 위를 지나가면, 닿는 즉시 해당 색상의 선이 절단되며 덮어쓰기가 진행됩니다 (`processIntersection`).
* **치유 (Healing) 메커니즘**:
  1. 드래그가 시작될 때, 클라이언트와 서버는 모두 세션 시작 시점의 깨끗한 전체 경로 맵인 `originalCommittedPaths` 복사본을 소유합니다.
  2. 사용자가 선을 그리다가 타 색상의 선을 잘라먹은 후, 마우스를 거꾸로 되돌려 **백트래킹**을 수행하면 `draftPath`가 축소됩니다.
  3. `draftPath`가 축소될 때마다 매번 `originalCommittedPaths` 상태를 기준으로 `processIntersection`을 **재계산**합니다.
  4. 따라서 이전에 임시로 잘렸던 타 색상의 선이 백트래킹 덕분에 아무 일도 없었던 것처럼 완전히 **치유(Heal)**되어 되살아납니다.

---

## 3. 사용자 편의성 및 디버그 정책 (UX & Diagnostics)

### 3.1 Z-Index 최적화
* 드래그 중인 활성 색상의 경로(`activeColorId`)는 화면 렌더링 시 **항상 가장 최상위 레이어(Highest Z-index)**에 배치됩니다.
* 잘못된 자가 교차나 보간 지연이 발생하더라도 렌더링 순서에 의해 어색함이 최소화되며 시각적 반응성이 극대화됩니다.

### 3.2 정밀 무결성 디버그 뷰어 (Integrity Diagnostics)
* **서버/로컬 오버레이**: 검증 실패 시 서버가 복원한 노선(노란 점선)과 클라이언트의 노선(초록 점선)을 캔버스 상에 오버레이 투사하여 비동기 오차가 발생한 셀을 시각적으로 즉시 식별할 수 있습니다.
* **로컬 시뮬레이션 복제**: 로컬 환경에서 시뮬레이션 엔진을 직접 한 단계씩 실행하여, 에러가 발생한 정확한 패킷 인덱스를 찾아냅니다.
* **JSON 상태 단일 복사 (Copy Simplified JSON)**:
  * 디버깅 시 개발자가 수동으로 콘솔이나 DB를 조회하지 않고도, 디버그 패널의 `[JSON 상태 복사]` 버튼 하나로 현재 레벨 설정(`seed`, `endpoints`)과 입력 스트림(`packetLog`), 클라이언트 맵 상태(`committedPaths`) 전체를 포맷팅된 JSON 형태로 클립보드에 복사할 수 있습니다. 이는 테스트 케이스 작성 및 재현 무결성 검사에 즉각 사용됩니다.

