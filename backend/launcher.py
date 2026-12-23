"""Small Windows menu. Dependency check is local and never installs packages."""
import sys, subprocess, os
from pathlib import Path
from backend.paths import ROOT

def main():
    os.chdir(ROOT)
    try:
        import sqlite3
        import openpyxl
        print("SQLite",sqlite3.sqlite_version," · openpyxl",openpyxl.__version__)
    except ImportError as e:
        print("모듈 확인 필요",e)
        print('sqlite3가 없으면 Python 배포판을 확인하세요. openpyxl은 아래 명령으로 설치합니다.')
        print(f'"{sys.executable}" -m pip install -r backend/requirements.txt')
        return 1
    mode=input("1. 예시 데이터   2. 실제 파일 검토   3. 패턴 분석만 (DB 미저장)   0. 종료\n선택 > ").strip()
    if mode=='3':
        from tkinter import Tk,filedialog
        from datetime import datetime
        import webbrowser
        root=Tk();root.withdraw()
        file=filedialog.askopenfilename(title='KPI 시트가 포함된 Daily 파일',filetypes=[('Excel','*.xlsx *.xlsm')])
        root.destroy()
        if not file:return 0
        (ROOT/'data').mkdir(exist_ok=True)
        dest=ROOT/'data'/('patterns_'+datetime.now().strftime('%Y%m%d_%H%M%S')+'.html')
        subprocess.run([sys.executable,'-m','backend.migration.patterns',file,'--output',str(dest)],check=True)
        webbrowser.open(dest.as_uri())
    elif mode in ('1','2'):
        return subprocess.call([sys.executable,'-m','backend.run']+(['--demo'] if mode=='1' else []))
    return 0

if __name__=='__main__':
    try:sys.exit(main())
    except KeyboardInterrupt:pass
