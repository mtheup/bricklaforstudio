import { useState, useEffect } from 'react';
import Editor from '@monaco-editor/react';

interface ScriptEditorProps {
  initialCode: string;
  onChange: (code: string) => void;
  language?: string;
}

export function ScriptEditor({ initialCode, onChange, language = "lua" }: ScriptEditorProps) {
  const [code, setCode] = useState(initialCode);

  useEffect(() => {
    setCode(initialCode);
  }, [initialCode]);

  const handleEditorChange = (value: string | undefined) => {
    const val = value || "";
    setCode(val);
    onChange(val);
  };

  return (
    <div className="w-full h-full flex flex-col bg-white">
      <Editor
        height="100%"
        defaultLanguage={language}
        language={language}
        value={code}
        onChange={handleEditorChange}
        theme="vs-light"
        options={{
          minimap: { enabled: false },
          fontSize: 14,
          wordWrap: 'on',
          scrollBeyondLastLine: false,
          automaticLayout: true,
        }}
      />
    </div>
  );
}
