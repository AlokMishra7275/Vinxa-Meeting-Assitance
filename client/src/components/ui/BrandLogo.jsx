export function BrandLogo({ size = 'md', showTagline = false }) {
  const iconDim = size === 'sm' ? 'h-7 w-7' : 'h-8 w-8';
  const textSize = size === 'sm' ? 'text-base' : 'text-lg';

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div
        className={`${iconDim} rounded-lg bg-gradient-to-br from-indigo-500 via-violet-500 to-blue-600 p-[1px] shadow-sm shadow-indigo-500/25`}
      >
        <div className="h-full w-full rounded-[7px] bg-[#0b1020] flex items-center justify-center">
          <svg
            viewBox="0 0 24 24"
            className="w-4 h-4 text-indigo-400"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 10v4" />
            <path d="M8 6v12" />
            <path d="M12 4v16" />
            <path d="M16 7v10" />
            <path d="M20 10v4" />
          </svg>
        </div>
      </div>
      <div className="flex flex-col">
        <span className={`${textSize} font-semibold tracking-tight text-white leading-none`}>
          Vinxa
        </span>
        {showTagline && (
          <span className="text-[11px] text-slate-400 mt-0.5 leading-none">
            Open a tab. Start talking.
          </span>
        )}
      </div>
    </div>
  );
}
