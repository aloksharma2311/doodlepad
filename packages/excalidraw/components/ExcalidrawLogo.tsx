import "./ExcalidrawLogo.scss";

const LogoIcon = () => (
  <svg
    viewBox="0 0 40 40"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="ExcalidrawLogo-icon"
    aria-hidden="true"
  >
    {/* Notepad body */}
    <rect
      x="6"
      y="7"
      width="24"
      height="28"
      rx="4"
      stroke="currentColor"
      strokeWidth="2.6"
      fill="none"
    />
    {/* Spiral binding rings */}
    <path
      d="M12 4.5v5M18 4.5v5M24 4.5v5"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
    />
    {/* Ruled sketch lines */}
    <path
      d="M11 16h12M11 22h10M11 28h7"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      opacity="0.7"
    />
    {/* Angled pencil */}
    <path
      d="M34.6 14.4a2.1 2.1 0 0 0-3 0l-9.2 9.2-1.4 4.4 4.4-1.4 9.2-9.2a2.1 2.1 0 0 0 0-3Z"
      fill="currentColor"
    />
  </svg>
);

const LogoText = () => (
  <svg
    viewBox="0 0 210 44"
    xmlns="http://www.w3.org/2000/svg"
    fill="none"
    className="ExcalidrawLogo-text"
    role="img"
    aria-label="Doodlepad"
  >
    <text
      x="0"
      y="33"
      fill="currentColor"
      fontFamily="Assistant, 'Segoe UI', system-ui, -apple-system, sans-serif"
      fontSize="36"
      fontWeight="700"
      letterSpacing="-0.02em"
    >
      Doodlepad
    </text>
  </svg>
);

type LogoSize = "xs" | "small" | "normal" | "large" | "custom";

interface LogoProps {
  size?: LogoSize;
  withText?: boolean;
  style?: React.CSSProperties;
  /**
   * If true, the logo will not be wrapped in a Link component.
   * The link prop will be ignored as well.
   * It will merely be a plain div.
   */
  isNotLink?: boolean;
}

export const ExcalidrawLogo = ({
  style,
  size = "small",
  withText,
}: LogoProps) => {
  return (
    <div className={`ExcalidrawLogo is-${size}`} style={style}>
      <LogoIcon />
      {withText && <LogoText />}
    </div>
  );
};
