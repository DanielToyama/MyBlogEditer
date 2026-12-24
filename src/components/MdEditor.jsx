import React, { useEffect, useRef } from 'react';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { basicSetup } from 'codemirror';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';

const normNl = (s) => String(s ?? '').replace(/\r\n?/g, '\n');

// CodeMirror 6 封装：受控 value + 命令 API（apiRef）+ 粘贴/拖拽文件回调
export default function MdEditor({ value, onChange, onFiles, onHtml, apiRef }) {
  const hostRef = useRef(null);
  const viewRef = useRef(null);
  const cbRef = useRef({});
  cbRef.current = { onChange, onFiles, onHtml };

  useEffect(() => {
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: normNl(value),
        extensions: [
          basicSetup,
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          EditorView.lineWrapping,
          EditorView.theme({
            '&': { fontSize: '15px' },
            '.cm-scroller': { fontFamily: 'var(--mono)' },
          }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cbRef.current.onChange?.(view.state.doc.toString());
          }),
          EditorView.domEventHandlers({
            paste(event) {
              const cd = event.clipboardData;
              if (!cd) return false;
              const files = [...(cd.files || [])];
              if (files.length) {
                event.preventDefault();
                cbRef.current.onFiles?.(files);
                return true;
              }
              const html = typeof cd.getData === 'function' ? cd.getData('text/html') : '';
              if (html) {
                event.preventDefault();
                cbRef.current.onHtml?.(html);
                return true;
              }
              return false;
            },
            drop(event) {
              const files = [...(event.dataTransfer?.files || [])];
              if (!files.length) return false;
              event.preventDefault();
              cbRef.current.onFiles?.(files);
              return true;
            },
          }),
        ],
      }),
    });
    viewRef.current = view;
    apiRef.current = {
      getValue: () => view.state.doc.toString(),
      focus: () => view.focus(),
      insert(text) {
        const sel = view.state.selection.main;
        const at = Math.min(sel.head, sel.anchor);
        view.dispatch({
          changes: { from: at, insert: text },
          selection: { anchor: at + text.length },
          scrollIntoView: true,
        });
        view.focus();
      },
      wrap(before, after = before) {
        const sel = view.state.selection.main;
        const text = view.state.sliceDoc(sel.from, sel.to) || '文本';
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: before + text + after },
          selection: {
            anchor: sel.from + before.length,
            head: sel.from + before.length + text.length,
          },
        });
        view.focus();
      },
      insertAtLineStart(text) {
        const sel = view.state.selection.main;
        const line = view.state.doc.lineAt(sel.from);
        view.dispatch({
          changes: { from: line.from, insert: text },
          selection: { anchor: line.from + text.length },
        });
        view.focus();
      },
    };
    return () => view.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 外部改 value（导入转换 / 恢复草稿）时同步进编辑器
  useEffect(() => {
    const view = viewRef.current;
    if (!view || value === undefined) return;
    const cur = view.state.doc.toString();
    const desired = normNl(value);
    if (desired !== cur) {
      view.dispatch({ changes: { from: 0, to: cur.length, insert: desired } });
    }
  }, [value]);

  return <div className="cm-host" ref={hostRef} />;
}
