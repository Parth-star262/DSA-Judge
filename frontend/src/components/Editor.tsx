'use client';
import dynamic from 'next/dynamic';

const MonacoEditor = dynamic(() => import('@monaco-editor/react'), {
  ssr: false,
  loading: () => (
    <div className="h-full bg-[#090b13] flex items-center justify-center text-slate-400 text-sm">
      Loading editor...
    </div>
  ),
});

interface EditorProps {
  code: string;
  language: string;
  onCodeChange: (code: string) => void;
  onLanguageChange: (lang: string) => void;
}

const LANGUAGES = [
  { id: 'cpp', label: 'C++17' },
  { id: 'java', label: 'Java' },
  { id: 'python', label: 'Python' },
  { id: 'javascript', label: 'JavaScript' },
];

export default function Editor({ code, language, onCodeChange, onLanguageChange }: EditorProps) {
  return (
    <div className="flex flex-col h-full min-w-0 bg-[#090b13]">
      {/* Language selector bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-white/[0.08] bg-[#0c0f1b]">
        <div className="flex items-center gap-1.5">
          {LANGUAGES.map((lang) => {
            const active = language === lang.id;
            return (
              <button
                key={lang.id}
                type="button"
                onClick={() => onLanguageChange(lang.id)}
                className={`px-3 py-1 rounded-md text-xs font-mono font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-500/40'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                {lang.label}
              </button>
            );
          })}
        </div>
        <span className="hidden sm:inline text-[11px] font-mono text-slate-500">
          Monaco IDE
        </span>
      </div>

      {/* Monaco Editor */}
      <div className="flex-1 min-h-0 min-w-0">
        <MonacoEditor
          height="100%"
          language={language === 'cpp' ? 'cpp' : language}
          value={code}
          onChange={(v) => onCodeChange(v || '')}
          theme="vs-dark"
          options={{
            fontSize: 14,
            fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
            minimap: { enabled: false },
            lineNumbers: 'on',
            scrollBeyondLastLine: false,
            wordWrap: 'on',
            tabSize: 4,
            automaticLayout: true,
            padding: { top: 14 },
          }}
        />
      </div>
    </div>
  );
}
