import React, {useMemo, useState} from 'react';
import {Check, Copy, Download, ExternalLink} from 'lucide-react';

interface GeeCodeViewerProps {
  code: string;
  radiusKm: number;
  onCopySuccess?: () => void;
}

interface HighlightToken {
  text: string;
  className: string;
}

function tokenizeJsLine(line: string): HighlightToken[] {
  const trimmed = line.trim();
  if (trimmed.startsWith('//')) {
    return [{text: line, className: 'text-slate-400 italic'}];
  }

  // Split inline comment if outside quotes
  let codePart = line;
  let commentPart = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length - 1; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '/' && line[i + 1] === '/' && !inSingle && !inDouble) {
      codePart = line.slice(0, i);
      commentPart = line.slice(i);
      break;
    }
  }

  const tokens: HighlightToken[] = [];
  const regex =
    /('[^']*'|"[^"]*"|\b(?:var|function|return|true|false|null)\b|\b(?:ee|Map|ui|Export|print)\b|-?\d+(?:\.\d+)?(?:e\d+)?)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(codePart)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        text: codePart.slice(lastIndex, match.index),
        className: 'text-slate-100',
      });
    }
    const val = match[0];
    let cls = 'text-slate-100';
    if (val.startsWith("'") || val.startsWith('"')) {
      cls = 'text-emerald-300';
    } else if (/^(var|function|return|true|false|null)$/.test(val)) {
      cls = 'text-sky-300 font-medium';
    } else if (/^(ee|Map|ui|Export|print)$/.test(val)) {
      cls = 'text-amber-300 font-medium';
    } else {
      cls = 'text-cyan-300';
    }
    tokens.push({text: val, className: cls});
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < codePart.length) {
    tokens.push({text: codePart.slice(lastIndex), className: 'text-slate-100'});
  }
  if (commentPart) {
    tokens.push({text: commentPart, className: 'text-slate-400 italic'});
  }
  if (tokens.length === 0) {
    tokens.push({text: ' ', className: 'text-slate-100'});
  }
  return tokens;
}

export const GeeCodeViewer: React.FC<GeeCodeViewerProps> = ({
  code,
  radiusKm,
  onCopySuccess,
}) => {
  const [copied, setCopied] = useState(false);

  const lines = useMemo(() => code.split('\n'), [code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      onCopySuccess?.();
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback copy via textarea
      const textarea = document.createElement('textarea');
      textarea.value = code;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      onCopySuccess?.();
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([code], {type: 'text/javascript;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `asuncion_srtm_${radiusKm.toFixed(1).replace('.', '_')}km_gee.js`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            Script Google Earth Engine (JavaScript)
          </span>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {lines.length} líneas · USGS/SRTMGL1_003
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Descargar .js
          </button>

          <a
            href="https://code.earthengine.google.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            Abrir Editor GEE
          </a>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                Copiado
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                Copiar script
              </>
            )}
          </button>
        </div>
      </div>

      <div className="bg-slate-950 text-slate-100 overflow-x-auto max-h-[540px] overflow-y-auto">
        <table className="w-full border-collapse text-xs font-mono leading-relaxed">
          <tbody>
            {lines.map((line, index) => {
              const tokens = tokenizeJsLine(line);
              return (
                <tr key={index} className="hover:bg-slate-900/70">
                  <td className="select-none text-right text-slate-500 pl-4 pr-3 py-0.5 border-r border-slate-800/80 w-12 align-top">
                    {index + 1}
                  </td>
                  <td className="pl-4 pr-6 py-0.5 whitespace-pre align-top">
                    {tokens.map((tok, tIdx) => (
                      <span key={tIdx} className={tok.className}>
                        {tok.text}
                      </span>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
