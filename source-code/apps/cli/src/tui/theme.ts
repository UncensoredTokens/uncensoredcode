export interface TuiTheme {
  color: boolean;
  bg?: string;
  bgPanel?: string;
  bgElevated?: string;
  bgCode?: string;
  bgUser?: string;
  userText?: string;
  bgComposer?: string;
  border?: string;
  borderFocus?: string;
  borderSubtle?: string;
  text?: string;
  textDim?: string;
  textFaint?: string;
  gold?: string;
  goldBright?: string;
  goldDim?: string;
  leaf?: string;
  leafDim?: string;
  red?: string;
  rose?: string;
  amber?: string;
  info?: string;
  reasoning?: string;
}

const LIGHT_PALETTE: Omit<TuiTheme, "color"> = {
  bg: "#f5f6f8",
  bgPanel: "#ffffff",
  bgElevated: "#e9ebf0",
  bgCode: "#f7f8fa",
  bgUser: "#3b57c6",
  userText: "#ffffff",
  bgComposer: "#ffffff",
  border: "#d8dce3",
  borderFocus: "#3b57c6",
  borderSubtle: "#e5e7eb",
  text: "#14161c",
  textDim: "#5a6070",
  textFaint: "#6b7183",
  gold: "#3b57c6",
  goldBright: "#3249ae",
  goldDim: "#2a3e96",
  leaf: "#1e7f4e",
  leafDim: "#16653e",
  red: "#c43c42",
  rose: "#9e2a30",
  amber: "#8a670f",
  info: "#3f7e93",
  reasoning: "#5a6070",
};

const DARK_PALETTE: Omit<TuiTheme, "color"> = {
  bg: "#0a0b0e",
  bgPanel: "#101216",
  bgElevated: "#1d2027",
  bgCode: "#0c0e12",
  bgUser: "#5570d2",
  userText: "#ffffff",
  bgComposer: "#101216",
  border: "#252934",
  borderFocus: "#5570d2",
  borderSubtle: "#1c1f26",
  text: "#ecedf1",
  textDim: "#9a9eaa",
  textFaint: "#868b9a",
  gold: "#5570d2",
  goldBright: "#9db2f7",
  goldDim: "#465fb9",
  leaf: "#58be86",
  leafDim: "#3f8f64",
  red: "#e07070",
  rose: "#f0a0a0",
  amber: "#d3a745",
  info: "#5c93a8",
  reasoning: "#9a9eaa",
};

export type ThemeMode = "light" | "dark";

let currentMode: ThemeMode = process.env.UNCENSOREDCODE_THEME?.toLowerCase() === "dark" ? "dark" : "light";

export function createTheme(options: { noColor?: boolean; mode?: ThemeMode } = {}): TuiTheme {
  const noColor = options.noColor ?? Boolean(process.env.NO_COLOR);
  if (noColor) {
    return { color: false };
  }
  const mode = options.mode ?? currentMode;
  return { color: true, ...(mode === "dark" ? DARK_PALETTE : LIGHT_PALETTE) };
}

export const theme: TuiTheme = createTheme();

export function getThemeMode(): ThemeMode {
  return currentMode;
}

export function setThemeMode(mode: ThemeMode): TuiTheme {
  currentMode = mode;
  if (theme.color) {
    Object.assign(theme, mode === "dark" ? DARK_PALETTE : LIGHT_PALETTE);
  }
  return theme;
}

export const reducedMotion = (): boolean => process.env.UNCENSOREDCODE_REDUCED_MOTION === "1" || process.env.UNCENSOREDCODE_REDUCED_MOTION === "true";
