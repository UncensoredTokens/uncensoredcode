export interface TuiTheme {
  color: boolean;
  bg?: string;
  bgPanel?: string;
  bgSidebar?: string;
  bgElevated?: string;
  bgCode?: string;
  bgUser?: string;
  bgUserCard?: string;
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
  heading?: string;
  codeInline?: string;
  modeBuild?: string;
  modePlan?: string;
  modeSwarm?: string;
}

const LIGHT_PALETTE: Omit<TuiTheme, "color"> = {
  bg: "#f6f7f9",
  bgPanel: "#ffffff",
  bgSidebar: "#f0f2f6",
  bgElevated: "#e9ecf2",
  bgCode: "#eef0f5",
  bgUser: "#3b57c6",
  bgUserCard: "#eef0f5",
  userText: "#14161c",
  bgComposer: "#ffffff",
  border: "#d5dae3",
  borderFocus: "#3b57c6",
  borderSubtle: "#e2e6ee",
  text: "#14161c",
  textDim: "#525868",
  textFaint: "#6e7587",
  gold: "#3b57c6",
  goldBright: "#3249ae",
  goldDim: "#2a3e96",
  leaf: "#1e7f4e",
  leafDim: "#16653e",
  red: "#c43c42",
  rose: "#9e2a30",
  amber: "#9a6700",
  info: "#2a7691",
  reasoning: "#5a6070",
  heading: "#3249ae",
  codeInline: "#1e7f4e",
  modeBuild: "#3b57c6",
  modePlan: "#9a6700",
  modeSwarm: "#1e7f4e",
};

const DARK_PALETTE: Omit<TuiTheme, "color"> = {
  bg: "#0a0b0e",
  bgPanel: "#101216",
  bgSidebar: "#0e1014",
  bgElevated: "#181b22",
  bgCode: "#0c0e12",
  bgUser: "#5570d2",
  bgUserCard: "#13161d",
  userText: "#ecedf1",
  bgComposer: "#13161d",
  border: "#252934",
  borderFocus: "#5570d2",
  borderSubtle: "#1b1f27",
  text: "#ecedf1",
  textDim: "#9a9eaa",
  textFaint: "#6f7585",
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
  heading: "#9db2f7",
  codeInline: "#58be86",
  modeBuild: "#5570d2",
  modePlan: "#d3a745",
  modeSwarm: "#58be86",
};

export function modeAccentColor(mode: "build" | "plan" | "swarm", colors: TuiTheme = theme): string | undefined {
  if (!colors.color) return undefined;
  if (mode === "plan") return colors.modePlan ?? colors.amber;
  if (mode === "swarm") return colors.modeSwarm ?? colors.leaf;
  return colors.modeBuild ?? colors.gold;
}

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
