"use client";

import React, { useState, useEffect, useRef } from "react";

export default function Home() {
  const [template, setTemplate] = useState<string>("<h1>Hello <%= name %>!</h1>\n<p>Welcome to the EJS Playground.</p>");
  const [data, setData] = useState<string>("{\n  \"name\": \"World\"\n}");
  const [htmlOutput, setHtmlOutput] = useState<string>("");
  const [isCompiling, setIsCompiling] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"visual" | "raw">("visual");

  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Validate JSON on change
  useEffect(() => {
    if (!data.trim()) {
      setJsonError(null);
      return;
    }
    try {
      JSON.parse(data);
      setJsonError(null);
    } catch (e: any) {
      setJsonError(e.message);
    }
  }, [data]);

  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(data);
      setData(JSON.stringify(parsed, null, 2));
      setJsonError(null);
    } catch (e: any) {
      setJsonError("Cannot format invalid JSON: " + e.message);
    }
  };

  const handleCompile = async () => {
    setIsCompiling(true);
    setError(null);
    try {
      const response = await fetch("/api/compile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template, data }),
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Compilation failed");
      }
      setHtmlOutput(result.html);
      
      // Update iframe content safely
      if (iframeRef.current) {
        const doc = iframeRef.current.contentDocument;
        if (doc) {
          doc.open();
          doc.write(result.html);
          doc.close();
        }
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsCompiling(false);
    }
  };

  // Keyboard shortcut Ctrl+Enter to compile
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        handleCompile();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [template, data]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, setter: React.Dispatch<React.SetStateAction<string>>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Check 5MB limit on client side too
    if (file.size > 5 * 1024 * 1024) {
      alert("File is too large. Maximum size is 5MB.");
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result;
      if (typeof content === "string") {
        setter(content);
      }
    };
    reader.readAsText(file);
    // reset input
    e.target.value = "";
  };

  const handleCopyOutput = () => {
    navigator.clipboard.writeText(htmlOutput).then(() => {
      // Could show a toast here
    });
  };

  const handleOpenNewTab = () => {
    const blob = new Blob([htmlOutput], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank");
  };

  return (
    <div className="min-h-screen flex flex-col p-6 gap-6">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold bg-gradient-to-r from-accent to-purple-500 bg-clip-text text-transparent">
            EJS Playground
          </h1>
          <p className="text-sm text-gray-400 mt-1">Instantly compile and preview Embedded JavaScript templates.</p>
        </div>
        <button
          onClick={handleCompile}
          disabled={isCompiling || !!jsonError}
          className="bg-accent hover:bg-accent-hover text-white font-medium py-2 px-6 rounded-lg transition-colors flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-accent/20"
        >
          {isCompiling ? (
            <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>
          )}
          Compile (Ctrl+Enter)
        </button>
      </header>

      {error && (
        <div className="bg-error/10 border border-error text-error px-4 py-3 rounded-lg flex items-center gap-3">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          {error}
        </div>
      )}

      <main className="grid grid-cols-1 lg:grid-cols-3 gap-6 flex-1 h-[calc(100vh-160px)]">
        {/* Template Input Section */}
        <section className="flex flex-col bg-surface border border-surface-border rounded-xl overflow-hidden shadow-xl">
          <div className="flex items-center justify-between p-3 border-b border-surface-border bg-surface-border/30">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><path d="m10 13-2 2 2 2"/><path d="m14 17 2-2-2-2"/></svg>
              EJS Template
            </h2>
            <label className="cursor-pointer text-xs bg-surface-border hover:bg-surface-border/80 px-2 py-1 rounded transition-colors text-gray-300">
              Upload .ejs
              <input type="file" accept=".ejs,.txt,.html" className="hidden" onChange={(e) => handleFileUpload(e, setTemplate)} />
            </label>
          </div>
          <textarea
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            className="flex-1 p-4 bg-transparent outline-none resize-none font-mono text-sm"
            placeholder="Enter your EJS template here..."
            spellCheck={false}
          />
        </section>

        {/* JSON Data Section */}
        <section className="flex flex-col bg-surface border border-surface-border rounded-xl overflow-hidden shadow-xl">
          <div className="flex items-center justify-between p-3 border-b border-surface-border bg-surface-border/30">
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 8h10"/><path d="M7 12h10"/><path d="M7 16h10"/></svg>
                JSON Data
              </h2>
              {jsonError ? (
                <span className="text-xs text-error font-medium" title={jsonError}>Invalid JSON</span>
              ) : (
                <span className="text-xs text-success font-medium">Valid</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button 
                onClick={handleFormatJson}
                className="text-xs bg-surface-border hover:bg-surface-border/80 px-2 py-1 rounded transition-colors text-gray-300"
              >
                Format
              </button>
              <label className="cursor-pointer text-xs bg-surface-border hover:bg-surface-border/80 px-2 py-1 rounded transition-colors text-gray-300">
                Upload .json
                <input type="file" accept=".json,.txt" className="hidden" onChange={(e) => handleFileUpload(e, setData)} />
              </label>
            </div>
          </div>
          <textarea
            value={data}
            onChange={(e) => setData(e.target.value)}
            className={`flex-1 p-4 bg-transparent outline-none resize-none font-mono text-sm ${jsonError ? 'border-2 border-error/50 m-1 rounded' : ''}`}
            placeholder={'{\n  "key": "value"\n}'}
            spellCheck={false}
          />
        </section>

        {/* Output Preview Section */}
        <section className="flex flex-col bg-surface border border-surface-border rounded-xl overflow-hidden shadow-xl">
          <div className="flex items-center justify-between p-3 border-b border-surface-border bg-surface-border/30">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent"><path d="M2 12h4l3-9 5 18 3-9h5"/></svg>
              Output
            </h2>
            <div className="flex items-center gap-2">
              <div className="flex bg-background rounded-lg p-0.5 border border-surface-border">
                <button
                  onClick={() => setViewMode("visual")}
                  className={`text-xs px-3 py-1 rounded-md transition-colors ${viewMode === "visual" ? "bg-surface text-white shadow-sm" : "text-gray-400 hover:text-gray-200"}`}
                >
                  Visual
                </button>
                <button
                  onClick={() => setViewMode("raw")}
                  className={`text-xs px-3 py-1 rounded-md transition-colors ${viewMode === "raw" ? "bg-surface text-white shadow-sm" : "text-gray-400 hover:text-gray-200"}`}
                >
                  Raw HTML
                </button>
              </div>
              <button 
                onClick={handleCopyOutput}
                title="Copy Output"
                className="p-1.5 text-gray-400 hover:text-white bg-surface-border hover:bg-surface-border/80 rounded transition-colors"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
              </button>
              <button 
                onClick={handleOpenNewTab}
                title="Open in new tab"
                className="p-1.5 text-gray-400 hover:text-white bg-surface-border hover:bg-surface-border/80 rounded transition-colors"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              </button>
            </div>
          </div>
          <div className="flex-1 relative bg-white dark:bg-gray-100">
            {viewMode === "visual" ? (
              <iframe
                ref={iframeRef}
                title="Output Preview"
                sandbox="allow-scripts"
                className="absolute inset-0 w-full h-full border-0"
              />
            ) : (
              <textarea
                readOnly
                value={htmlOutput}
                className="absolute inset-0 w-full h-full p-4 bg-[#1e1e1e] text-[#d4d4d4] outline-none resize-none font-mono text-sm"
              />
            )}
            {!htmlOutput && viewMode === "visual" && (
              <div className="absolute inset-0 flex items-center justify-center text-gray-400 text-sm">
                Compile to see preview
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
