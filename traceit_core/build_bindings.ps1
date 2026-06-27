# [아키텍처 단계: v2 build_bindings.ps1 바인딩 빌드 오토메이션]
# 파워쉘 환경에서 wasm-pack 및 maturin을 활용해 파이썬과 WASM 패키지를 상호 충돌 없이 각각 빌드할 수 있는 파이프라인.

Param(
    [string]$Target = "all" # wasm, python, or all
)

$ErrorActionPreference = "Stop"

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host " Flow Free Rust (v2) 하이브리드 빌더 시작 " -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan

if ($Target -eq "wasm" -or $Target -eq "all") {
    Write-Host "`n[WASM Build] wasm-pack 빌드 개시..." -ForegroundColor Yellow
    # wasm feature를 활성화하고 기본 feature(python)를 제외하여 WASM 타겟으로 빌드합니다.
    wasm-pack build --out-dir pkg_traceit_core -- --features wasm --no-default-features
    Write-Host "[WASM Build] 완료: ./pkg_traceit_core 디렉토리를 참조하십시오." -ForegroundColor Green
}

if ($Target -eq "python" -or $Target -eq "all") {
    Write-Host "`n[Python Build] maturin 빌드 및 가상환경(venv) 개발용 설치 개시..." -ForegroundColor Yellow
    # python feature를 활성화하여 로컬 파이썬 가상환경에 다이렉트 이식합니다.
    maturin develop --features python
    Write-Host "[Python Build] 완료: 로컬 파이썬 가상환경에서 traceit_core 패키지를 임포트하여 사용 가능합니다." -ForegroundColor Green
}

Write-Host "`n=========================================" -ForegroundColor Cyan
Write-Host " 빌드 프로세스가 모두 성공적으로 끝났습니다. " -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan
