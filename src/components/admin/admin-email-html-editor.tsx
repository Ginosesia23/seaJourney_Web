'use client';

import CodeMirror from '@uiw/react-codemirror';
import { html } from '@codemirror/lang-html';
import { EditorView } from '@codemirror/view';
import { createTheme } from '@uiw/codemirror-themes';
import { tags as t } from '@lezer/highlight';
import { useTheme } from 'next-themes';
import { useMemo } from 'react';

import { cn } from '@/lib/utils';

const lightTheme = createTheme({
  theme: 'light',
  settings: {
    background: '#fafafa',
    foreground: '#1e1e1e',
    caret: '#172b42',
    selection: '#bfdbfe',
    selectionMatch: '#dbeafe',
    lineHighlight: '#f1f5f9',
    gutterBackground: '#f4f4f5',
    gutterForeground: '#71717a',
    gutterBorder: '#e4e4e7',
  },
  styles: [
    { tag: t.tagName, color: '#0550ae' },
    { tag: t.angleBracket, color: '#64748b' },
    { tag: t.attributeName, color: '#116329' },
    { tag: t.attributeValue, color: '#0a3069' },
    { tag: t.string, color: '#0a3069' },
    { tag: t.comment, color: '#6a737d', fontStyle: 'italic' },
    { tag: t.keyword, color: '#cf222e' },
    { tag: t.meta, color: '#8250df' },
  ],
});

const darkTheme = createTheme({
  theme: 'dark',
  settings: {
    background: '#0c0c0e',
    foreground: '#e4e4e7',
    caret: '#3EA7F5',
    selection: '#1e3a5f',
    selectionMatch: '#1e293b',
    lineHighlight: '#18181b',
    gutterBackground: '#09090b',
    gutterForeground: '#71717a',
    gutterBorder: '#27272a',
  },
  styles: [
    { tag: t.tagName, color: '#7ee787' },
    { tag: t.angleBracket, color: '#8b949e' },
    { tag: t.attributeName, color: '#79c0ff' },
    { tag: t.attributeValue, color: '#a5d6ff' },
    { tag: t.string, color: '#a5d6ff' },
    { tag: t.comment, color: '#8b949e', fontStyle: 'italic' },
    { tag: t.keyword, color: '#ff7b72' },
    { tag: t.meta, color: '#d2a8ff' },
  ],
});

type AdminEmailHtmlEditorProps = {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  minHeight?: number;
};

export function AdminEmailHtmlEditor({
  value,
  onChange,
  className,
  minHeight = 420,
}: AdminEmailHtmlEditorProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const extensions = useMemo(
    () => [
      html(),
      EditorView.lineWrapping,
      EditorView.theme({
        '&': { fontSize: '12px' },
        '.cm-content': {
          fontFamily:
            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          lineHeight: '1.55',
        },
        '.cm-scroller': { overflow: 'auto' },
        '&.cm-focused': { outline: 'none' },
      }),
    ],
    [],
  );

  return (
    <div
      className={cn(
        'overflow-hidden rounded-md border border-border',
        className,
      )}
    >
      <CodeMirror
        value={value}
        height={`${minHeight}px`}
        theme={isDark ? darkTheme : lightTheme}
        extensions={extensions}
        onChange={onChange}
        basicSetup={{
          lineNumbers: true,
          foldGutter: true,
          highlightActiveLine: true,
          bracketMatching: true,
          autocompletion: true,
          closeBrackets: true,
          indentOnInput: true,
        }}
        placeholder="<!DOCTYPE html>…"
      />
    </div>
  );
}
