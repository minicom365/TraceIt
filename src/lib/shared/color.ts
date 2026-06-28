// [개발명세서 - 공통] HSL 및 OKLCH 수식 기반 무한 색상 생성기 (TS 포팅 버전)
// traceit_core Rust 버전의 oklch_to_rgb 및 get_procedural_color를 TypeScript로 그대로 이식함.

export function oklchToRgb(l: number, c: number, h: number): [number, number, number] {
  const hRad = (h * Math.PI) / 180;
  const a = c * Math.cos(hRad);
  const bVal = c * Math.sin(hRad);

  // OKLAB -> LMS
  const l_ = l + 0.3963377774 * a + 0.2158037573 * bVal;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * bVal;
  const s_ = l - 0.0894841775 * a - 1.2914855480 * bVal;

  const lCube = Math.pow(l_, 3);
  const mCube = Math.pow(m_, 3);
  const sCube = Math.pow(s_, 3);

  // LMS -> Linear RGB
  const rLin = 4.0767416621 * lCube - 3.3077115913 * mCube + 0.2309699292 * sCube;
  const gLin = -1.2684380046 * lCube + 2.6097574011 * mCube - 0.3413193965 * sCube;
  const bLin = -0.0041960863 * lCube - 0.7034186147 * mCube + 1.7076147010 * sCube;

  const gammaCorrect = (val: number) => {
    if (val <= 0.0031308) {
      return 12.92 * val;
    } else {
      return 1.055 * Math.pow(val, 1.0 / 2.4) - 0.055;
    }
  };

  const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

  const r = Math.round(clamp(gammaCorrect(rLin), 0.0, 1.0) * 255);
  const g = Math.round(clamp(gammaCorrect(gLin), 0.0, 1.0) * 255);
  const b = Math.round(clamp(gammaCorrect(bLin), 0.0, 1.0) * 255);

  return [r, g, b];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => {
    const hex = n.toString(16);
    return hex.length === 1 ? '0' + hex : hex;
  };
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hslToHex(h: number, s: number, l: number): string {
  const hNorm = ((h % 360) + 360) % 360;
  const sNorm = s / 100;
  const lNorm = l / 100;

  const c = (1.0 - Math.abs(2.0 * lNorm - 1.0)) * sNorm;
  const x = c * (1.0 - Math.abs(((hNorm / 60.0) % 2.0) - 1.0));
  const m = lNorm - c / 2.0;

  let r = 0, g = 0, b = 0;
  if (hNorm < 60) {
    [r, g, b] = [c, x, 0];
  } else if (hNorm < 120) {
    [r, g, b] = [x, c, 0];
  } else if (hNorm < 180) {
    [r, g, b] = [0, c, x];
  } else if (hNorm < 240) {
    [r, g, b] = [0, x, c];
  } else if (hNorm < 300) {
    [r, g, b] = [x, 0, c];
  } else {
    [r, g, b] = [c, 0, x];
  }

  const rFinal = Math.round(Math.max(0, Math.min(255, (r + m) * 255)));
  const gFinal = Math.round(Math.max(0, Math.min(255, (g + m) * 255)));
  const bFinal = Math.round(Math.max(0, Math.min(255, (b + m) * 255)));

  return rgbToHex(rFinal, gFinal, bFinal);
}

export interface ProceduralColor {
  index: number;
  wrap_factor: number;
  space: string;
  values: number[];
  css: string;
  hex: string;
}

export function getProceduralColor(
  index: number,
  colorSpace: string = 'oklch',
  template: string = 'vivid',
  shiftMode: string = 'wrap'
): ProceduralColor {
  const defaultStart = colorSpace === 'hsl' ? [0.0, 85.0, 70.0] : [0.70, 0.25, 0.0];
  const start = [...defaultStart];
  const dist = colorSpace === 'hsl' ? [137.507764, -5.0, -5.0] : [-0.5, -0.5, 137.507764];

  const hStart = colorSpace === 'oklch' ? start[2] : start[0];
  const hDist = colorSpace === 'oklch' ? dist[2] : dist[0];

  const rawHue = hStart + index * hDist;
  const hue = ((rawHue % 360) + 360) % 360;

  const factor = shiftMode === 'wrap' ? Math.floor(rawHue / 360) : index;

  let finalValues = [0, 0, 0];
  let css = '';
  let hex = '';

  if (colorSpace === 'hsl') {
    let finalS = start[1];
    let finalL = start[2];
    const factorF = factor;

    switch (template) {
      case 'pastel':
        finalS = 65.0 + 10.0 * Math.sin(factorF * 1.1);
        finalL = 82.0 + 5.0 * Math.cos(factorF * 1.1);
        break;
      case 'vivid':
        finalS = 95.0 + 5.0 * Math.sin(factorF * 0.9);
        finalL = 50.0 + 5.0 * Math.cos(factorF * 0.9);
        break;
      case 'grayscale':
        finalS = 0.0;
        const val = ((start[2] / 100) + factorF * 0.6180339887) % 1.0;
        finalL = 10.0 + (val < 0 ? val + 1.0 : val) * 80.0;
        break;
      case 'dark':
        finalS = 45.0 + 10.0 * Math.sin(factorF * 0.85);
        finalL = 20.0 + 5.0 * Math.cos(factorF * 0.85);
        break;
      case 'neon':
        finalS = 100.0;
        finalL = 60.0 + 8.0 * Math.sin(factorF * 1.5);
        break;
      default:
        finalS = ((start[1] + factorF * dist[1]) % 101 + 101) % 101;
        finalL = ((start[2] + factorF * dist[2]) % 101 + 101) % 101;
        break;
    }

    finalL = Math.max(25.0, finalL - factorF * 6.5);

    const roundedH = Math.round(hue * 10) / 10;
    const roundedS = Math.round(finalS * 10) / 10;
    const roundedL = Math.round(finalL * 10) / 10;

    finalValues = [roundedH, roundedS, roundedL];
    css = `hsl(${roundedH}, ${roundedS}%, ${roundedL}%)`;
    hex = hslToHex(roundedH, roundedS, roundedL);
  } else {
    // oklch
    let lVal = start[0];
    let cVal = start[1];
    const factorF = factor;

    switch (template) {
      case 'pastel':
        lVal = 0.84 + 0.04 * Math.cos(factorF * 1.1);
        cVal = 0.08 + 0.03 * Math.sin(factorF * 1.1);
        break;
      case 'vivid':
        lVal = 0.62 + 0.06 * Math.cos(factorF * 0.9);
        cVal = 0.22 + 0.04 * Math.sin(factorF * 0.9);
        break;
      case 'grayscale':
        cVal = 0.0;
        const val = (start[0] + factorF * 0.6180339887) % 1.0;
        lVal = 0.15 + (val < 0 ? val + 1.0 : val) * 0.75;
        break;
      case 'dark':
        lVal = 0.28 + 0.05 * Math.cos(factorF * 0.85);
        cVal = 0.10 + 0.03 * Math.sin(factorF * 0.85);
        break;
      case 'neon':
        lVal = 0.75 + 0.05 * Math.cos(factorF * 1.5);
        cVal = 0.26 + 0.04 * Math.sin(factorF * 1.5);
        break;
      default:
        lVal = (((start[0] + factorF * dist[0]) % 1.0001) + 1.0001) % 1.0001;
        cVal = (((start[1] + factorF * dist[1]) % 0.4001) + 0.4001) % 0.4001;
        break;
    }

    lVal = Math.max(0.25, lVal - factorF * 0.065);

    const roundedL = Math.round(lVal * 1000) / 1000;
    const roundedC = Math.round(cVal * 1000) / 1000;
    const roundedH = Math.round(hue * 10) / 10;

    finalValues = [roundedL, roundedC, roundedH];
    css = `oklch(${Math.round(roundedL * 100)}% ${roundedC} ${roundedH})`;

    const [r, g, b] = oklchToRgb(roundedL, roundedC, roundedH);
    hex = rgbToHex(r, g, b);
  }

  return {
    index,
    wrap_factor: factor,
    space: colorSpace,
    values: finalValues,
    css,
    hex,
  };
}
