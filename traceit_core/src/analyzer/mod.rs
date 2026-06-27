// [아키텍처 단계: v2 src/analyzer/mod.rs 랜드마크 분석기 이식]
// utils::center 모듈의 대칭성 분석 커널을 연동하여, 
// 격자 왜곡 보정에 적합한 기하 랜드마크 좌표(endpoint, corner) 및 위상 연결 상태를 필터링/추출하는 모듈.

use crate::utils::center::analyze_symmetry;

pub fn extract_landmark_info(img: &[Vec<u8>]) -> Option<((usize, usize), String, bool)> {
    if let Some(res) = analyze_symmetry(img) {
        // 랜드마크로 적합한 형상(endpoint 또는 corner)이며 위상적으로 연결이 보장된 경우만 채택
        if (res.shape_type == "endpoint" || res.shape_type == "corner") && res.is_connected {
            return Some((res.center, res.shape_type, res.is_connected));
        }
    }
    None
}
