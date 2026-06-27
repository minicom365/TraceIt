// [아키텍처 단계: v2 Rust lib.rs 진입점 설계]
// python feature 활성화 시 PyO3 모듈을 레지스터하고, 모듈 구성 요소를 bindings 폴더로 위임함.

pub mod core;
pub mod analyzer;
pub mod solver;
pub mod generator;
pub mod verifier;
pub mod utils;
pub mod bindings;

#[cfg(feature = "python")]
use pyo3::prelude::*;

#[cfg(feature = "python")]
#[pymodule]
fn flowfree_v2(m: &Bound<'_, PyModule>) -> PyResult<()> {
    bindings::python::register_python_module(m)?;
    Ok(())
}
