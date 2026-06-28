// [아키텍처 단계: v2 src/utils/color.rs 수식 기반 무한 색상 생성기 포팅]
// HSL 및 OKLCH 지각 균일 공간 변환식과 0도 경계 변위 누적(wrap)을 포함하여 
// 파이썬 procedural_color_picker.py의 모든 규칙을 Pure Rust로 완벽 이식함.

use serde::{Serialize, Deserialize};

#[derive(Serialize, Deserialize, Clone)]
pub struct ProceduralColor {
    pub index: usize,
    pub wrap_factor: i32,
    pub space: String,
    pub values: Vec<f64>,
    pub css: String,
    pub hex: String,
}

pub fn oklch_to_rgb(l: f64, c: f64, h: f64) -> (u8, u8, u8) {
    let h_rad = h.to_radians();
    let a = c * h_rad.cos();
    let b = c * h_rad.sin();

    // OKLAB -> LMS
    let l_ = l + 0.3963377774 * a + 0.2158037573 * b;
    let m_ = l - 0.1055613458 * a - 0.0638541728 * b;
    let s_ = l - 0.0894841775 * a - 1.2914855480 * b;

    let l_cube = l_.powi(3);
    let m_cube = m_.powi(3);
    let s_cube = s_.powi(3);

    // LMS -> Linear RGB
    let r_lin = 4.0767416621 * l_cube - 3.3077115913 * m_cube + 0.2309699292 * s_cube;
    let g_lin = -1.2684380046 * l_cube + 2.6097574011 * m_cube - 0.3413193965 * s_cube;
    let b_lin = -0.0041960863 * l_cube - 0.7034186147 * m_cube + 1.7076147010 * s_cube;

    let gamma_correct = |val: f64| -> f64 {
        if val <= 0.0031308 {
            12.92 * val
        } else {
            1.055 * val.powf(1.0 / 2.4) - 0.055
        }
    };

    let r = (gamma_correct(r_lin).clamp(0.0, 1.0) * 255.0).round() as u8;
    let g = (gamma_correct(g_lin).clamp(0.0, 1.0) * 255.0).round() as u8;
    let b = (gamma_correct(b_lin).clamp(0.0, 1.0) * 255.0).round() as u8;

    (r, g, b)
}

pub fn rgb_to_hex(r: u8, g: u8, b: u8) -> String {
    format!("#{:02x}{:02x}{:02x}", r, g, b)
}

pub fn hsl_to_hex(h: f64, s: f64, l: f64) -> String {
    let h_norm = h.rem_euclid(360.0);
    let s_norm = s / 100.0;
    let l_norm = l / 100.0;

    let c = (1.0 - (2.0 * l_norm - 1.0).abs()) * s_norm;
    let x = c * (1.0 - ((h_norm / 60.0).rem_euclid(2.0) - 1.0).abs());
    let m = l_norm - c / 2.0;

    let (r, g, b) = if h_norm < 60.0 {
        (c, x, 0.0)
    } else if h_norm < 120.0 {
        (x, c, 0.0)
    } else if h_norm < 180.0 {
        (0.0, c, x)
    } else if h_norm < 240.0 {
        (0.0, x, c)
    } else if h_norm < 300.0 {
        (x, 0.0, c)
    } else {
        (c, 0.0, x)
    };

    let r_final = ((r + m) * 255.0).round().clamp(0.0, 255.0) as u8;
    let g_final = ((g + m) * 255.0).round().clamp(0.0, 255.0) as u8;
    let b_final = ((b + m) * 255.0).round().clamp(0.0, 255.0) as u8;

    rgb_to_hex(r_final, g_final, b_final)
}

pub fn get_procedural_color(
    index: usize,
    start_color: Option<Vec<f64>>,
    distance: Option<Vec<f64>>,
    color_space: &str,
    template: &str,
    shift_mode: &str,
) -> ProceduralColor {
    let default_start = if color_space == "hsl" {
        vec![0.0, 85.0, 70.0]
    } else {
        vec![0.70, 0.25, 0.0]
    };
    let start = start_color.unwrap_or(default_start);

    let default_dist = if color_space == "oklch" {
        vec![-0.05, -0.05, 137.507764]
    } else {
        vec![137.507764, -10.0, -5.0]
    };
    let dist = distance.unwrap_or(default_dist);

    let h_start = if color_space == "oklch" { start[2] } else { start[0] };
    let h_dist = if color_space == "oklch" { dist[2] } else { dist[0] };

    let raw_hue = h_start + (index as f64) * h_dist;
    let hue = raw_hue.rem_euclid(360.0);

    let factor = if shift_mode == "wrap" {
        (raw_hue / 360.0).floor() as i32
    } else {
        index as i32
    };

    let mut final_values = vec![0.0, 0.0, 0.0];
    let css: String;
    let hex: String;

    if color_space == "hsl" {
        let mut final_s = start[1];
        let mut final_l = start[2];

        let factor_f = factor as f64;
        match template {
            "pastel" => {
                final_s = 65.0 + 10.0 * (factor_f * 1.1).sin();
                final_l = 82.0 + 5.0 * (factor_f * 1.1).cos();
            }
            "vivid" => {
                final_s = 95.0 + 5.0 * (factor_f * 0.9).sin();
                final_l = 50.0 + 5.0 * (factor_f * 0.9).cos();
            }
            "grayscale" => {
                final_s = 0.0;
                final_l = 10.0 + (((start[2] / 100.0) + factor_f * 0.6180339887).rem_euclid(1.0)) * 80.0;
            }
            "dark" => {
                final_s = 45.0 + 10.0 * (factor_f * 0.85).sin();
                final_l = 20.0 + 5.0 * (factor_f * 0.85).cos();
            }
            "neon" => {
                final_s = 100.0;
                final_l = 60.0 + 8.0 * (factor_f * 1.5).sin();
            }
            _ => { // custom
                if dist.len() >= 3 {
                    final_s = (start[1] + factor_f * dist[1]).rem_euclid(101.0);
                    final_l = (start[2] + factor_f * dist[2]).rem_euclid(101.0);
                }
            }
        }

        // 회전당 밝기 감색 적용 (한 바퀴당 6.5% 감산, 최소 25%)
        final_l = (final_l - factor_f * 6.5).max(25.0);

        let rounded_h = (hue * 10.0).round() / 10.0;
        let rounded_s = (final_s * 10.0).round() / 10.0;
        let rounded_l = (final_l * 10.0).round() / 10.0;

        final_values = vec![rounded_h, rounded_s, rounded_l];
        css = format!("hsl({}, {}%, {}%)", rounded_h, rounded_s, rounded_l);
        hex = hsl_to_hex(rounded_h, rounded_s, rounded_l);
    } else {
        // oklch
        let mut l_val = start[0];
        let mut c_val = start[1];

        let factor_f = factor as f64;
        match template {
            "pastel" => {
                l_val = 0.84 + 0.04 * (factor_f * 1.1).cos();
                c_val = 0.08 + 0.03 * (factor_f * 1.1).sin();
            }
            "vivid" => {
                l_val = 0.62 + 0.06 * (factor_f * 0.9).cos();
                c_val = 0.22 + 0.04 * (factor_f * 0.9).sin();
            }
            "grayscale" => {
                c_val = 0.0;
                l_val = 0.15 + ((start[0] + factor_f * 0.6180339887).rem_euclid(1.0)) * 0.75;
            }
            "dark" => {
                l_val = 0.28 + 0.05 * (factor_f * 0.85).cos();
                c_val = 0.10 + 0.03 * (factor_f * 0.85).sin();
            }
            "neon" => {
                l_val = 0.75 + 0.05 * (factor_f * 1.5).cos();
                c_val = 0.26 + 0.04 * (factor_f * 1.5).sin();
            }
            _ => { // custom
                if dist.len() >= 3 {
                    l_val = (start[0] + factor_f * dist[0]).rem_euclid(1.0001);
                    c_val = (start[1] + factor_f * dist[1]).rem_euclid(0.4001);
                }
            }
        }

        // 회전당 밝기 감색 적용 (한 바퀴당 0.065 감산, 최소 0.25)
        l_val = (l_val - factor_f * 0.065).max(0.25);

        let rounded_l = (l_val * 1000.0).round() / 1000.0;
        let rounded_c = (c_val * 1000.0).round() / 1000.0;
        let rounded_h = (hue * 10.0).round() / 10.0;

        final_values = vec![rounded_l, rounded_c, rounded_h];
        css = format!("oklch({}% {} {})", (rounded_l * 100.0).round(), rounded_c, rounded_h);
        
        let (r, g, b) = oklch_to_rgb(rounded_l, rounded_c, rounded_h);
        hex = rgb_to_hex(r, g, b);
    }

    ProceduralColor {
        index,
        wrap_factor: factor,
        space: color_space.to_string(),
        values: final_values,
        css,
        hex,
    }
}
