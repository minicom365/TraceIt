// [아키텍처 단계: v2 src/bindings/mod.rs 조건부 모듈 게이트웨이]
// python 과 wasm 피처 플래그에 따라 해당 바인딩 모듈을 각각 선택적으로 컴파일하도록 통제함.

#[cfg(feature = "python")]
pub mod python;

#[cfg(feature = "wasm")]
pub mod wasm;
