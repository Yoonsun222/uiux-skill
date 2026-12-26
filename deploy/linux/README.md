# DeepFlow Linux 팀 서버

한 대의 Linux 서버에 설치하고 50명이 각자 브라우저로 접속하는 구성이다. Docker Engine과 Docker Compose v2가 필요하다. 서버의 인터넷 연결은 설치 중 이미지와 Python 패키지를 내려받는 데 사용한다. 팀원은 사내망이나 회사 VPN을 통해 접속한다.

## 설치 전 확인

- 서버의 실제 운영체제와 Docker 사용 가능 여부를 확인한다. 테스트 기준은 Linux 컨테이너, CPU 4개 한도, 메모리 2GiB 한도다. 이 수치는 운영 최소 사양이 아니다. 운영 시작점으로 4 vCPU, RAM 8GiB, 로컬 SSD를 권장하며 첨부량에 맞춰 용량을 결정한다.
- 고정 사내 IPv4, 해당 주소를 가리키는 사내 DNS 이름, 이름과 일치하는 서버 인증서 체인과 개인키(각각 PEM)를 준비한다. 자동 시작용 개인키는 비밀번호 입력 없이 읽을 수 있어야 한다. 인증서 신뢰 체인은 팀원 PC에서 확인한다. 개인키는 메신저나 저장소에 올리지 않는다.
- 팀원 대역에서만 TCP 8443으로 접속하도록 방화벽과 라우팅을 설정한다. 설치 과정에서 네트워크 정책은 변경하지 않는다. Docker가 재부팅 시 시작되도록 서버 설정을 확인한다. 이 패키지는 Linux host 네트워크를 사용한다.
- 설치 디렉터리를 서버 로컬 디스크에 둔다. 설치 파일과 상위 디렉터리의 쓰기 권한은 운영자에게만 준다. 앱은 UID/GID 10001로 실행한다. 기존 계정과의 충돌 및 SELinux, rootless Docker 등 운영 환경의 권한 정책은 사전에 확인한다.

## 새로 설치

아래 주소와 파일은 예시다. 신뢰할 수 있는 설치본을 새 폴더에 풀고 프로젝트 루트에서 실행한다.

```bash
tar -xzf DeepFlow-Linux.tar.gz
cd DeepFlow-Linux
sudo bash deploy/linux/install.sh deepflow.example.internal 192.168.10.25 /etc/pki/deepflow/fullchain.pem /etc/pki/deepflow/private.key
```

서버 터미널에서 최초 관리자 ID, 표시 이름, 12자 이상 비밀번호를 입력한다. 서버 시작 후 표시되는 주소에서 로그인한다. 예시 주소는 https://deepflow.example.internal:8443/team/workspace 이다. 시스템 관리에서 사용자별 계정과 열람 영역을 지정하고 공동 편집할 업무에 참여자를 추가한다.

**기존 DB가 있다면** 새 관리자 등록 전에 이관부터 한다. 기존 서버의 검증된 최신 백업을 준비하고 기존 서버를 종료한다. 새로 푼 패키지에서 다음과 같이 복사한 뒤 위 설치 명령을 실행한다. 기존 DB가 있는 디렉터리에는 덮어쓰지 않는다.

```bash
sudo install -d -m 0700 deploy/linux/runtime
sudo install -d -o 10001 -g 10001 -m 0700 deploy/linux/runtime/data
sudo install -o 10001 -g 10001 -m 0600 /path/to/verified-backup.sqlite3 deploy/linux/runtime/data/deepflow.sqlite3
```

## 업무 화면

업무 캘린더에서 월별 일정과 확정 기록을 조회한다. 분석 지식 라이브러리에는 확정 기록에 연결한 원인과 해결 방법을 공유한다. 시스템 관리에서 팀장 계정의 업무 영역을 지정하고 ‘팀장 대시보드 열람’을 켜면 해당 영역의 업무량과 기한 초과 항목을 볼 수 있다. 관리자는 기본으로 열람할 수 있다.

## 운영 명령

아래 명령은 deploy/linux에서 실행한다.

```bash
cd deploy/linux
sudo docker compose ps
sudo docker compose exec -T team python launch.py status
sudo docker compose logs --tail 80 team
sudo docker compose restart team
```

- 중지하려면 `sudo docker compose stop`, 다시 켜려면 `sudo docker compose up -d --wait`를 사용한다. 자동 시작 정책은 unless-stopped다. 직접 중지한 컨테이너는 직접 시작한다. 재시작 후 사용자는 다시 로그인한다.
- 상태 검사는 30초마다 서버 내부에서 TLS 연결과 로그인 화면 응답을 확인한다. 직원 PC에서 접속 가능 여부, 인증서 신뢰 여부와 DNS는 별도로 확인한다. unhealthy 상태는 점검 신호다.
- 초기 등록이 중단되었다면 runtime/config/team.json과 인증서 경로를 확인한 후 `sudo docker compose run --rm --no-deps team python launch.py init`을 다시 실행하고 서버를 시작한다. 기존 관리자는 유지한다.
- 한국 시각 기준 매일 18시에 서버가 백업한다. 설정 화면의 백업 목록과 runtime/data/deepflow.sqlite3.backups를 확인한다. 같은 디스크에 누적되므로 별도 보호된 저장소에 복사하고 용량을 정기 점검한다. 원본 DB와 백업은 업무 내용과 계정 정보를 포함한다.
- 인증서를 갱신할 때는 runtime/config/fullchain.pem과 private.key를 새 파일로 교체한다. 소유자 10001:10001과 권한 0400을 유지하고 재시작한다.
- 업데이트 전에는 먼저 백업한다. runtime 폴더는 보존하고 서버를 중지한 뒤 앱 파일만 교체한다. `sudo docker compose build team`과 `sudo docker compose up -d --wait`로 반영한다. DB 파일은 네트워크 드라이브에서 공유하지 않는다.

## 부하 재검증

테스트는 임시 DB와 자체 발급한 일회성 인증서로 컨테이너 내부에서만 실행한다. 운영 DB를 연결하지 않는다. 별도의 테스트 장비에서 프로젝트 루트 기준으로 실행한다.

```bash
sudo docker build -t deepflow-load -f deploy/linux/Dockerfile .
sudo docker run --rm --network none --cpus 4 --memory 2g deepflow-load python tests/performance/team_load.py
```

기존 기록 1,000개와 업무 100개, 사용자 50개를 생성한다. 50개 세션의 로그인, 홈 API 250건, 초안 저장 150건, 초안 재조회와 확정 50건을 실행하고 작성자·본문·DB 무결성을 확인한다. 이 검증은 API 기준이며 실제 사내 네트워크, 전체 브라우저 렌더링, 대용량 Excel 동시 업로드, 장시간 운영 부하는 별도 확인이 필요하다.
