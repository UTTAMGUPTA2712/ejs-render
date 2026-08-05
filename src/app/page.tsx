"use client";

import React, { useState, useEffect, useRef } from "react";
import Editor from "@monaco-editor/react";

interface SavedTemplate {
  id: string;
  name: string;
  template: string;
  data: string;
  updatedAt: number;
}

// ----------------------------------------------------
// Faker-like Mock Value Dictionary
// ----------------------------------------------------
const RESERVED_IDENTIFIERS = new Set([
  "true", "false", "null", "undefined", "NaN", "Infinity", "this", "arguments"
]);

function getMockValue(fieldName: string, index: number = 1): any {
  const name = fieldName.toLowerCase();
  // camelCase/snake_case -> lowercase tokens, so short abbreviations (id, is, has, num, pic)
  // only match whole words instead of any substring of the field name.
  const tokens = fieldName
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map(t => t.toLowerCase());

  const mocks: Record<string, string[]> = {
    email: ["alex.rivera@example.com", "sarah.chen@example.com", "marcus.vance@example.com"],
    name: ["Alex Rivera", "Sarah Chen", "Marcus Vance"],
    title: ["Implement EJS compiler with Monaco editor", "Review Kubernetes cluster config schemas", "Analyze deployment pipeline scripts"],
    project: ["Project Padmasana", "Apollo Launchpad", "EJS Playground Pro"],
    company: ["ZenMonk Labs", "Google DeepMind", "Antigravity Corp"],
    date: [
      new Date().toLocaleDateString(undefined, { dateStyle: "medium" }),
      new Date(Date.now() + 86400000).toLocaleDateString(undefined, { dateStyle: "medium" }),
      new Date(Date.now() + 172800000).toLocaleDateString(undefined, { dateStyle: "medium" })
    ],
    url: ["https://zenmonk.io", "https://antigravity.dev", "https://github.com/google/gemini"],
    status: ["Pending", "In Progress", "Completed"],
    description: ["Deploy build tasks safely.", "Audit and refactor backend services.", "Optimize layouts for mobile viewport stacks."],
    city: ["San Francisco", "Austin", "New York"],
    country: ["United States", "Canada", "United Kingdom"],
    phone: ["+1 (555) 234-5678", "+1 (555) 876-5432", "+1 (555) 345-6789"]
  };

  const keys = Object.keys(mocks);
  for (const key of keys) {
    if (name.includes(key)) {
      const idx = (index - 1) % mocks[key].length;
      return mocks[key][idx];
    }
  }

  // Fallbacks based on common names (token-prefix match, e.g. "pic" matches "picture"
  // but not "topic"; "id" matches "userId" but not "paid"/"valid"/"guidance")
  if (tokens.some(t => t.startsWith("id"))) return index === 1 ? "usr_8fa389d" : "usr_2da84a9";
  if (tokens.some(t => t.startsWith("count") || t.startsWith("num") || t.startsWith("amount"))) return index === 1 ? 5 : 12;
  if (tokens.some(t => t.startsWith("is") || t.startsWith("has") || t.startsWith("active") || t.startsWith("enabled"))) return true;
  if (tokens.some(t => t.startsWith("avatar") || t.startsWith("logo") || t.startsWith("image") || t.startsWith("pic") || t.startsWith("img"))) {
    return "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=80&fit=crop";
  }

  // Generic key template fallback
  return `{{${fieldName}}}`;
}

// ----------------------------------------------------
// Smart EJS Parser & Variable Detector
// ----------------------------------------------------
function scanEjsVariables(template: string) {
  const vars: string[] = [];
  const loops: { array: string; item: string; index?: string }[] = [];

  // Find loops: tasks.forEach(task =>  /  tasks.forEach((task, i) =>  /  tasks.forEach(function(task, i) {
  const forEachRegex = /<%\s*([a-zA-Z_$][a-zA-Z0-9_$.]*)\.forEach\s*\(\s*(?:function\s*\(\s*(\w+)\s*(?:,\s*(\w+)\s*)?\)|\(\s*(\w+)\s*(?:,\s*(\w+)\s*)?\)|(\w+))\s*(?:=>)?\s*\{?\s*%>/g;
  let match;
  while ((match = forEachRegex.exec(template)) !== null) {
    const arrayName = match[1];
    const itemName = match[2] || match[4] || match[6];
    const indexName = match[3] || match[5];
    if (!loops.some(l => l.array === arrayName)) {
      loops.push({ array: arrayName, item: itemName, index: indexName });
    }
  }

  // Find loops: for (let task of tasks)
  const forOfRegex = /<%\s*(?:for|for\s*\(var|for\s*\(let|for\s*\(const)\s+(\w+)\s+(?:of|in)\s+([a-zA-Z_$][a-zA-Z0-9_$.]*)\s*\)\s*\{?\s*%>/g;
  while ((match = forOfRegex.exec(template)) !== null) {
    const itemName = match[1];
    const arrayName = match[2];
    if (!loops.some(l => l.array === arrayName)) {
      loops.push({ array: arrayName, item: itemName });
    }
  }

  // Loop index variables (the "i" in forEach((item, i) => ...)) are plain numbers,
  // not data fields, so they must never leak into the generated JSON as top-level keys.
  const indexVarNames = new Set(loops.map(l => l.index).filter((v): v is string => Boolean(v)));

  // Find all unescaped / raw outputs <%= name %> and <%- name %>
  const ejsTagsRegex = /<%[=-]([\s\S]*?)%>/g;
  while ((match = ejsTagsRegex.exec(template)) !== null) {
    const content = match[1].trim();
    // Validate if it looks like a clean variable path
    if (/^[a-zA-Z_$][a-zA-Z0-9_$.]*$/.test(content)) {
      // "locals.x" / "this.x" are just aliases for "x" on the render data object itself
      let path = content;
      if (path.startsWith("locals.")) path = path.slice("locals.".length);
      else if (path.startsWith("this.")) path = path.slice("this.".length);

      const root = path.split(".")[0];
      if (RESERVED_IDENTIFIERS.has(root) || indexVarNames.has(root)) {
        continue;
      }

      if (!vars.includes(path)) {
        vars.push(path);
      }
    }
  }

  return { vars, loops };
}

function parseEjsTemplate(template: string): any {
  const result: any = {};
  const { vars, loops } = scanEjsVariables(template);

  // Helper to set nested keys inside our result object
  const setNestedKey = (obj: any, path: string[], value: any) => {
    let current = obj;
    for (let i = 0; i < path.length - 1; i++) {
      const part = path[i];
      if (current[part] === undefined) {
        current[part] = {};
      }
      current = current[part];
    }
    
    const lastPart = path[path.length - 1];
    if (current[lastPart] === undefined) {
      current[lastPart] = value;
    }
  };

  // Initialize detected loops as empty arrays in result
  loops.forEach(({ array }) => {
    const path = array.split(".");
    setNestedKey(result, path, []);
  });

  // Find or create the array container for a loop's (possibly dotted) array path,
  // creating plain objects for intermediate segments and only an array for the last one.
  const getOrCreateArrayContainer = (arrayPath: string[]) => {
    let current = result;
    for (let i = 0; i < arrayPath.length; i++) {
      const p = arrayPath[i];
      const isLast = i === arrayPath.length - 1;
      if (isLast) {
        if (!Array.isArray(current[p])) current[p] = [];
      } else if (typeof current[p] !== "object" || current[p] === null || Array.isArray(current[p])) {
        current[p] = {};
      }
      current = current[p];
    }
    return current;
  };

  // Populate variables
  vars.forEach((variable) => {
    const parts = variable.split(".");

    // Check if this variable starts with any active loop item name
    let handledByLoop = false;
    for (const { array, item } of loops) {
      if (parts[0] === item) {
        // It belongs inside the array object!
        const current = getOrCreateArrayContainer(array.split("."));

        // Ensure array has at least one template item object
        if (current.length === 0) {
          current.push({});
        }

        const innerPath = parts.slice(1);
        if (innerPath.length > 0) {
          // Add the nested property to the first object in that array
          setNestedKey(current[0], innerPath, getMockValue(innerPath[innerPath.length - 1], 1));
        } else if (typeof current[0] !== "object" || current[0] === null || Object.keys(current[0]).length === 0) {
          // Bare item reference (e.g. <%= task %>) means the array holds primitives, not objects
          current[0] = getMockValue(item, 1);
        }
        handledByLoop = true;
        break;
      }
    }

    if (!handledByLoop) {
      // Normal variable, e.g. "name", "appUrl", "user.email"
      setNestedKey(result, parts, getMockValue(parts[parts.length - 1], 1));
    }
  });

  // Ensure loop arrays have a second item for repeating lists tests
  const cloneWithFreshMocks = (src: any): any => {
    const out: any = {};
    Object.keys(src).forEach((key) => {
      const val = src[key];
      out[key] = (val !== null && typeof val === "object" && !Array.isArray(val))
        ? cloneWithFreshMocks(val)
        : getMockValue(key, 2);
    });
    return out;
  };

  loops.forEach(({ array, item }) => {
    const arrayPath = array.split(".");
    let current = result;
    for (const p of arrayPath) {
      current = current?.[p];
    }
    if (!Array.isArray(current) || current.length === 0) return;

    const item1 = current[0];
    if (item1 !== null && typeof item1 === "object" && !Array.isArray(item1)) {
      current.push(cloneWithFreshMocks(item1));
    } else {
      // Primitive-array loop: push a second mock primitive instead of Object.keys(item1)
      current.push(getMockValue(item, 2));
    }
  });

  return result;
}

const DEFAULT_REACT_EMAIL_TEMPLATE = `import { Html, Head, Body, Container, Heading, Text, Button } from "@react-email/components";

export default function Email({ name }: { name: string }) {
  return (
    <Html>
      <Head />
      <Body style={{ fontFamily: "sans-serif", backgroundColor: "#f6f6f6", padding: "24px 0" }}>
        <Container style={{ backgroundColor: "#ffffff", padding: "32px", borderRadius: "8px" }}>
          <Heading as="h1">Hello {name}!</Heading>
          <Text>Welcome to the React Email Playground.</Text>
          <Button
            href="https://react.email"
            style={{ background: "#000", color: "#fff", padding: "12px 20px", borderRadius: "6px" }}
          >
            Get Started
          </Button>
        </Container>
      </Body>
    </Html>
  );
}
`;

// ----------------------------------------------------
// Page Component
// ----------------------------------------------------
export default function Home() {
  const [templateMode, setTemplateMode] = useState<"ejs" | "react-email">("ejs");
  const [template, setTemplate] = useState<string>("<h1>Hello <%= name %>!</h1>\n<p>Welcome to the EJS Playground.</p>");
  const [reactEmailCode, setReactEmailCode] = useState<string>(DEFAULT_REACT_EMAIL_TEMPLATE);
  const [data, setData] = useState<string>("{\n  \"name\": \"World\"\n}");
  const [htmlOutput, setHtmlOutput] = useState<string>("");
  const [isCompiling, setIsCompiling] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"visual" | "raw">("visual");
  const [emailMode, setEmailMode] = useState<boolean>(false);

  // Local Storage Library States
  const [savedTemplates, setSavedTemplates] = useState<SavedTemplate[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [activeTemplateName, setActiveTemplateName] = useState<string>("Untitled Template");
  
  // Track original content for unsaved change detection
  const [originalTemplate, setOriginalTemplate] = useState<string>("<h1>Hello <%= name %>!</h1>\n<p>Welcome to the EJS Playground.</p>");
  const [originalData, setOriginalData] = useState<string>("{\n  \"name\": \"World\"\n}");
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);

  // UI / Collapsible Panel States
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);
  const [isSaveModalOpen, setIsSaveModalOpen] = useState<boolean>(false);
  const [newTemplateName, setNewTemplateName] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [collapsed, setCollapsed] = useState<{
    template: boolean;
    data: boolean;
    preview: boolean;
  }>({
    template: false,
    data: false,
    preview: false,
  });

  // Toggleable Mock Helper Pane inside JSON panel
  const [isMockHelperOpen, setIsMockHelperOpen] = useState<boolean>(true);
  const [detectedVars, setDetectedVars] = useState<string[]>([]);
  const [detectedLoops, setDetectedLoops] = useState<{ array: string; item: string }[]>([]);
  const [copysuccess, setCopySuccess] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const jsonEditorRef = useRef<any>(null);

  // Monaco Editor Instance Hooks
  const [ejsEditor, setEjsEditor] = useState<any>(null);
  const [jsonDataEditor, setJsonDataEditor] = useState<any>(null);

  // Parse EJS template live in editor for sub-sidebar variables list
  useEffect(() => {
    try {
      const { vars, loops } = scanEjsVariables(template);
      setDetectedVars(vars);
      setDetectedLoops(loops);
    } catch (e) {
      // Ignore intermediate syntax errors
    }
  }, [template]);

  // Trigger editor layout refresh when collapse state changes or screen resizes
  useEffect(() => {
    const handleResize = () => {
      if (ejsEditor) ejsEditor.layout();
      if (jsonDataEditor) jsonDataEditor.layout();
    };
    
    // Add layout trigger for resizing
    window.addEventListener("resize", handleResize);
    
    // Force redraw layout when panel states change
    const timer = setTimeout(() => {
      handleResize();
    }, 150);

    return () => {
      window.removeEventListener("resize", handleResize);
      clearTimeout(timer);
    };
  }, [collapsed, isMockHelperOpen, ejsEditor, jsonDataEditor]);

  // Monaco Editor Options
  const editorOptions = {
    minimap: { enabled: false },
    fontSize: 13,
    fontFamily: "var(--font-mono), monospace",
    lineNumbers: "on" as const,
    automaticLayout: true,
    scrollBeyondLastLine: false,
    tabSize: 2,
    wordWrap: "on" as const,
    padding: { top: 8, bottom: 8 },
    cursorBlinking: "smooth" as const,
    cursorSmoothCaretAnimation: "on" as const,
    smoothScrolling: true,
    roundedSelection: true,
    renderLineHighlight: "all" as const,
    scrollbar: {
      vertical: "visible" as const,
      horizontal: "visible" as const,
      verticalScrollbarSize: 8,
      horizontalScrollbarSize: 8,
    }
  };

  const handleJsonEditorMount = (editor: any) => {
    jsonEditorRef.current = editor;
    setJsonDataEditor(editor);
  };

  // Load saved templates list on mount (client-side only)
  useEffect(() => {
    try {
      const stored = localStorage.getItem("ejs_saved_templates");
      if (stored) {
        setSavedTemplates(JSON.parse(stored));
      }
    } catch (e) {
      console.error("Failed to load saved templates", e);
    }
  }, []);

  // Compute if active workspace contains unsaved changes
  useEffect(() => {
    setHasUnsavedChanges(template !== originalTemplate || data !== originalData);
  }, [template, data, originalTemplate, originalData]);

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

  // Format JSON using Monaco's native engine
  const handleFormatJson = () => {
    if (jsonEditorRef.current) {
      jsonEditorRef.current.getAction("editor.action.formatDocument")?.run();
    } else {
      try {
        const parsed = JSON.parse(data);
        setData(JSON.stringify(parsed, null, 2));
        setJsonError(null);
      } catch (e: any) {
        setJsonError("Cannot format invalid JSON: " + e.message);
      }
    }
  };

  const handleCompile = async () => {
    setIsCompiling(true);
    setError(null);
    try {
      const isReactEmail = templateMode === "react-email";
      const response = await fetch(isReactEmail ? "/api/compile-react-email" : "/api/compile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isReactEmail ? { template: reactEmailCode, data } : { template, data, emailMode }
        ),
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

  // Helper to persist templates list
  const saveListToLocalStorage = (list: SavedTemplate[]) => {
    try {
      localStorage.setItem("ejs_saved_templates", JSON.stringify(list));
      setSavedTemplates(list);
    } catch (e) {
      console.error("Failed to write templates to localStorage", e);
    }
  };

  // Overwrite existing template, or prompt to name if new
  const handleQuickSave = () => {
    if (activeTemplateId) {
      const updated = savedTemplates.map((item) => {
        if (item.id === activeTemplateId) {
          return {
            ...item,
            template,
            data,
            updatedAt: Date.now(),
          };
        }
        return item;
      });
      saveListToLocalStorage(updated);
      setOriginalTemplate(template);
      setOriginalData(data);
    } else {
      setNewTemplateName("");
      setIsSaveModalOpen(true);
    }
  };

  // Create a brand new template entry in storage
  const handleSaveAs = (name: string) => {
    if (!name.trim()) return;
    const newId = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 11);
    const newTemplateItem: SavedTemplate = {
      id: newId,
      name: name.trim(),
      template,
      data,
      updatedAt: Date.now(),
    };
    const updated = [newTemplateItem, ...savedTemplates];
    saveListToLocalStorage(updated);
    setActiveTemplateId(newId);
    setActiveTemplateName(name.trim());
    setOriginalTemplate(template);
    setOriginalData(data);
    setIsSaveModalOpen(false);
  };

  // Load a selected template into editor
  const handleLoadTemplate = (item: SavedTemplate) => {
    if (hasUnsavedChanges) {
      if (!confirm("You have unsaved changes in your active workspace. Load this template anyway?")) {
        return;
      }
    }
    setTemplate(item.template);
    setData(item.data);
    setActiveTemplateId(item.id);
    setActiveTemplateName(item.name);
    setOriginalTemplate(item.template);
    setOriginalData(item.data);
    setError(null);
    setHtmlOutput("");
    setIsSidebarOpen(false);
  };

  // Delete template with confirmation
  const handleDeleteTemplate = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirm("Are you sure you want to delete this template from your local library?")) {
      const updated = savedTemplates.filter((item) => item.id !== id);
      saveListToLocalStorage(updated);
      if (activeTemplateId === id) {
        setActiveTemplateId(null);
        setActiveTemplateName("Untitled Template");
        // Keep active code intact, but original is reset so it shows unsaved changes state
        setOriginalTemplate("");
        setOriginalData("");
      }
    }
  };

  // Start with a clean slate
  const handleNewTemplate = () => {
    if (hasUnsavedChanges) {
      if (!confirm("You have unsaved changes. Are you sure you want to discard them and start new?")) {
        return;
      }
    }
    const defaultTemplate = "<h1>Hello <%= name %>!</h1>\n<p>Welcome to the EJS Playground.</p>";
    const defaultData = "{\n  \"name\": \"World\"\n}";
    setTemplate(defaultTemplate);
    setData(defaultData);
    setActiveTemplateId(null);
    setActiveTemplateName("Untitled Template");
    setOriginalTemplate(defaultTemplate);
    setOriginalData(defaultData);
    setError(null);
    setHtmlOutput("");
    if (iframeRef.current) {
      const doc = iframeRef.current.contentDocument;
      if (doc) {
        doc.open();
        doc.write("");
        doc.close();
      }
    }
  };

  // Panel Collapsible Actions
  const togglePanel = (panel: "template" | "data" | "preview") => {
    setCollapsed((prev) => {
      const next = { ...prev, [panel]: !prev[panel] };
      // Ensure at least one panel remains visible
      if (next.template && next.data && next.preview) {
        return prev;
      }
      return next;
    });
  };

  const focusPanel = (panel: "template" | "data" | "preview") => {
    setCollapsed({
      template: panel !== "template",
      data: panel !== "data",
      preview: panel !== "preview",
    });
  };

  const expandAllPanels = () => {
    setCollapsed({
      template: false,
      data: false,
      preview: false,
    });
  };

  // Intercept Keyboard Shortcuts (Ctrl+S / Ctrl+Enter)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") {
        e.preventDefault();
        handleQuickSave();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        handleCompile();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [template, data, activeTemplateId, savedTemplates, originalTemplate, originalData]);

  // File Upload Handlers
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, setter: React.Dispatch<React.SetStateAction<string>>) => {
    const file = e.target.files?.[0];
    if (!file) return;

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
    e.target.value = "";
  };

  // Export the entire saved template library plus the active workspace as one JSON file
  const handleExportConfig = () => {
    const config = {
      version: 1,
      exportedAt: Date.now(),
      savedTemplates,
      workspace: {
        template,
        data,
        activeTemplateId,
        activeTemplateName,
      },
    };
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ejs-playground-config-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Import a previously exported configuration file, merging templates and restoring the workspace
  const handleImportConfig = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result;
      if (typeof content !== "string") return;
      try {
        const parsed = JSON.parse(content);
        if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.savedTemplates)) {
          throw new Error("File does not look like a valid EJS Playground configuration.");
        }

        const unsavedWarning = hasUnsavedChanges ? " This will discard your current unsaved changes." : "";
        if (!confirm(`Import ${parsed.savedTemplates.length} template(s) into your library and load the saved workspace?${unsavedWarning}`)) {
          return;
        }

        // Merge imported templates into the existing library; imported entries win on id collision
        const merged = [...savedTemplates];
        parsed.savedTemplates.forEach((incoming: SavedTemplate) => {
          if (!incoming || typeof incoming.id !== "string" || typeof incoming.template !== "string" || typeof incoming.data !== "string") return;
          const idx = merged.findIndex((t) => t.id === incoming.id);
          if (idx >= 0) merged[idx] = incoming;
          else merged.push(incoming);
        });
        saveListToLocalStorage(merged);

        const ws = parsed.workspace;
        if (ws && typeof ws.template === "string" && typeof ws.data === "string") {
          setTemplate(ws.template);
          setData(ws.data);
          setActiveTemplateId(typeof ws.activeTemplateId === "string" ? ws.activeTemplateId : null);
          setActiveTemplateName(typeof ws.activeTemplateName === "string" ? ws.activeTemplateName : "Untitled Template");
          setOriginalTemplate(ws.template);
          setOriginalData(ws.data);
          setError(null);
          setHtmlOutput("");
        }
      } catch (err: any) {
        alert("Failed to import configuration: " + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleCopyOutput = () => {
    navigator.clipboard.writeText(htmlOutput).then(() => {
      // Done
    });
  };

  const handleOpenNewTab = () => {
    const blob = new Blob([htmlOutput], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank");
  };

  // Auto generate Smart Mock Data
  const handleSmartMockGenerate = () => {
    try {
      const generated = parseEjsTemplate(template);
      const jsonStr = JSON.stringify(generated, null, 2);
      setData(jsonStr);
      setJsonError(null);
    } catch (e: any) {
      alert("Failed to generate smart mock data: " + e.message);
    }
  };

  const triggerCopyNotice = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopySuccess(text);
    setTimeout(() => setCopySuccess(null), 1500);
  };

  // Filter templates list by search query
  const filteredTemplates = savedTemplates.filter((item) =>
    item.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const editorLoadingPlaceholder = (
    <div className="absolute inset-0 flex items-center justify-center bg-[#1e1e1e] text-gray-500 font-mono text-xs select-none">
      <svg className="animate-spin h-5 w-5 text-accent mr-2" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
      Loading Editor...
    </div>
  );

  const fakerPresetsList = [
    { label: "👤 Name Preset", value: "\"user\": \"Alex Rivera\"" },
    { label: "📧 Email Preset", value: "\"email\": \"alex.rivera@example.com\"" },
    { label: "💼 Project Title", value: "\"projectTitle\": \"Project Padmasana\"" },
    { label: "🏢 Company Name", value: "\"company\": \"ZenMonk Labs\"" },
    { label: "📅 Current Date", value: `"date": "${new Date().toLocaleDateString(undefined, { dateStyle: "medium" })}"` },
    { label: "🔗 Website URL", value: "\"url\": \"https://zenmonk.io\"" },
    { label: "📞 Phone Number", value: "\"phone\": \"+1 (555) 234-5678\"" },
    { label: "📊 Status Badge", value: "\"status\": \"Pending\"" },
    { label: "📝 Description", value: "\"description\": \"Review active config schemas.\"" }
  ];

  return (
    <div className="min-h-screen h-auto lg:h-screen lg:max-h-screen flex flex-col p-6 gap-6 relative overflow-y-auto lg:overflow-hidden w-full max-w-full overflow-x-hidden">
      
      {/* Sidebar Drawer Backdrop overlay */}
      {isSidebarOpen && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-xs z-40 transition-opacity duration-300"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Library Sidebar Drawer */}
      <aside className={`fixed inset-y-0 left-0 w-80 bg-surface/95 backdrop-blur-md border-r border-surface-border z-50 transition-all duration-300 flex flex-col shadow-2xl ${isSidebarOpen ? "translate-x-0 opacity-100" : "-translate-x-full opacity-0"}`}>
        <div className="flex items-center justify-between p-4 border-b border-surface-border">
          <h2 className="text-lg font-bold flex items-center gap-2 text-white">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent"><path d="m20 20-1.5-3.5L15 15l-3.5-1.5L15 12l1.5-3.5L18 12l3.5 1.5-3.5 1.5Z"/><path d="M22 10v6H2v-6a2 2 0 0 1 2-2h4l2-3h4l2 3h4a2 2 0 0 1 2 2z"/><path d="M12 17a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/></svg>
            Library List
          </h2>
          <button
            onClick={() => setIsSidebarOpen(false)}
            className="p-1.5 hover:bg-surface-border/50 rounded-lg transition-colors text-gray-400 hover:text-white"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </button>
        </div>

        {/* Import / Export Configuration */}
        <div className="flex items-center gap-2 p-3 border-b border-surface-border bg-surface-border/10">
          <button
            onClick={handleExportConfig}
            title="Export your template library and current workspace as a JSON file"
            className="flex-1 flex items-center justify-center gap-1.5 text-xs bg-surface-border hover:bg-surface-border/80 px-2.5 py-1.5 rounded-lg transition-colors text-gray-300 hover:text-white cursor-pointer"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            Export
          </button>
          <label
            title="Import a previously exported configuration JSON file"
            className="flex-1 flex items-center justify-center gap-1.5 text-xs bg-surface-border hover:bg-surface-border/80 px-2.5 py-1.5 rounded-lg transition-colors text-gray-300 hover:text-white cursor-pointer"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            Import
            <input type="file" accept=".json" className="hidden" onChange={handleImportConfig} />
          </label>
        </div>

        {/* Library Search */}
        <div className="p-3 border-b border-surface-border bg-surface-border/10">
          <div className="relative">
            <input
              type="text"
              placeholder="Search templates..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-background border border-surface-border rounded-lg pl-9 pr-3 py-2 text-sm focus:outline-none focus:border-accent transition-colors text-white"
            />
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="absolute left-3 top-3 text-gray-500"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          </div>
        </div>

        {/* Library Items */}
        <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
          {filteredTemplates.length === 0 ? (
            <div className="text-center py-10 text-sm text-gray-500">
              {searchQuery ? "No matching templates" : "Your library is empty"}
            </div>
          ) : (
            filteredTemplates.map((item) => (
              <div
                key={item.id}
                onClick={() => handleLoadTemplate(item)}
                className={`group flex flex-col gap-1.5 p-3.5 rounded-lg border text-left cursor-pointer transition-all ${activeTemplateId === item.id ? "border-accent bg-accent/5 hover:bg-accent/10" : "border-surface-border bg-surface-border/10 hover:bg-surface-border/30"}`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm truncate max-w-[190px] text-white">
                    {item.name}
                  </span>
                  <button
                    onClick={(e) => handleDeleteTemplate(item.id, e)}
                    className="opacity-0 group-hover:opacity-100 p-1 hover:bg-error/25 hover:text-error text-gray-400 rounded transition-all"
                    title="Delete template"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
                  </button>
                </div>
                <span className="text-[10px] text-gray-400">
                  Modified {new Date(item.updatedAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
                </span>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Save Template Modal */}
      {isSaveModalOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center z-50 p-4 transition-opacity duration-300">
          <div 
            className="bg-surface border border-surface-border rounded-xl w-full max-w-md overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-surface-border bg-surface-border/20">
              <h3 className="font-bold text-lg text-white">Save Template As</h3>
              <button 
                onClick={() => setIsSaveModalOpen(false)}
                className="p-1 hover:bg-surface-border/50 rounded-lg transition-colors text-gray-400 hover:text-white"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
              </button>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); handleSaveAs(newTemplateName); }} className="p-4 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-gray-400 font-semibold">Template Name</label>
                <input
                  type="text"
                  placeholder="e.g. Task Complete Notification"
                  value={newTemplateName}
                  onChange={(e) => setNewTemplateName(e.target.value)}
                  className="bg-background border border-surface-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-accent transition-colors text-white"
                  autoFocus
                  required
                />
              </div>
              <div className="flex justify-end gap-3 mt-2">
                <button
                  type="button"
                  onClick={() => setIsSaveModalOpen(false)}
                  className="px-4 py-2 text-sm bg-surface-border hover:bg-surface-border/80 rounded-lg transition-colors text-gray-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newTemplateName.trim()}
                  className="px-4 py-2 text-sm bg-accent hover:bg-accent-hover disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors text-white font-medium"
                >
                  Save Template
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Header View */}
      <header className="flex flex-col gap-4 border-b border-surface-border/50 pb-4">
        {/* Top Row: Logo/Title & Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 w-full">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-bold bg-gradient-to-r from-accent to-purple-500 bg-clip-text text-transparent tracking-tight">
              EJS Playground
            </h1>
            <div className="flex items-center gap-1.5 bg-surface border border-surface-border px-2.5 py-0.5 rounded-full text-[11px] font-medium text-gray-300 select-none">
              <span className="truncate max-w-[120px]">{activeTemplateName}</span>
              {hasUnsavedChanges ? (
                <div className="flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
                  <span className="text-[10px] text-amber-500/80 font-semibold">Edited</span>
                </div>
              ) : (
                <div className="flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-success" />
                  <span className="text-[10px] text-success/80 font-semibold">Saved</span>
                </div>
              )}
            </div>
          </div>
          
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              onClick={handleNewTemplate}
              className="flex-1 sm:flex-initial bg-surface border border-surface-border hover:bg-surface-border/60 text-gray-300 hover:text-white font-medium py-2 px-3.5 rounded-lg transition-colors flex items-center justify-center gap-1.5 text-xs sm:text-sm cursor-pointer"
              title="Start with new empty workspace"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
              New
            </button>

            <button
              onClick={handleQuickSave}
              className={`flex-1 sm:flex-initial font-medium py-2 px-3.5 rounded-lg transition-all flex items-center justify-center gap-1.5 text-xs sm:text-sm cursor-pointer ${hasUnsavedChanges ? "bg-accent/15 border border-accent text-accent hover:bg-accent/25" : "bg-surface border border-surface-border hover:bg-surface-border/60 text-gray-400 hover:text-white"}`}
              title="Save current workspace changes (Ctrl+S)"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
              Save
            </button>
            
            {templateMode === "ejs" && (
              <button
                onClick={() => setEmailMode((prev) => !prev)}
                className={`flex-1 sm:flex-initial font-medium py-2 px-3.5 rounded-lg transition-all flex items-center justify-center gap-1.5 text-xs sm:text-sm cursor-pointer ${emailMode ? "bg-amber-500/15 border border-amber-500 text-amber-400 hover:bg-amber-500/25" : "bg-surface border border-surface-border hover:bg-surface-border/60 text-gray-400 hover:text-white"}`}
                title="Email Mode: strips <script> tags and inlines all CSS onto elements (keeping @media in a <style> block) so the output renders correctly in email clients like Outlook and Gmail, which don't support scripts or most CSS."
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
                Email Mode
              </button>
            )}

            <button
              onClick={handleCompile}
              disabled={isCompiling || !!jsonError}
              className="flex-1 sm:flex-initial bg-accent hover:bg-accent-hover text-white font-medium py-2 px-4.5 rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-accent/20 text-xs sm:text-sm cursor-pointer"
              title="Compile template to visual iframe (Ctrl+Enter)"
            >
              {isCompiling ? (
                <svg className="animate-spin h-3.5 w-3.5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
              ) : (
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>
              )}
              Compile
            </button>
          </div>
        </div>

        {/* Bottom Row: Library & Layout Toggles */}
        <div className="flex items-center gap-3 flex-wrap w-full">
          {/* Library Button */}
          <button
            onClick={() => setIsSidebarOpen(true)}
            className="p-2 bg-surface border border-surface-border hover:bg-surface-border/60 text-gray-300 hover:text-white rounded-lg transition-colors flex items-center justify-center gap-2 group cursor-pointer"
            title="Open Template Library"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="group-hover:scale-105 transition-transform text-accent"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>
            <span className="text-xs font-semibold">Library</span>
            {savedTemplates.length > 0 && (
              <span className="bg-accent/20 text-accent border border-accent/30 text-[9px] px-1.5 py-0.5 rounded-full font-bold">
                {savedTemplates.length}
              </span>
            )}
          </button>
          
          <div className="h-5 w-px bg-surface-border/60" />

          {/* Collapsible Panel Quick Controls */}
          <div className="flex bg-surface border border-surface-border rounded-lg p-0.5 select-none items-center">
            <button
              onClick={() => togglePanel("template")}
              className={`text-[10px] sm:text-xs px-2.5 py-1.5 rounded-md transition-all cursor-pointer ${!collapsed.template ? "bg-surface-border text-white font-medium shadow-xs" : "text-gray-400 hover:text-gray-200"}`}
              title="Toggle EJS Template Panel"
            >
              Template
            </button>
            <button
              onClick={() => togglePanel("data")}
              className={`text-[10px] sm:text-xs px-2.5 py-1.5 rounded-md transition-all cursor-pointer ${!collapsed.data ? "bg-surface-border text-white font-medium shadow-xs" : "text-gray-400 hover:text-gray-200"}`}
              title="Toggle JSON Data Panel"
            >
              Data
            </button>
            <button
              onClick={() => togglePanel("preview")}
              className={`text-[10px] sm:text-xs px-2.5 py-1.5 rounded-md transition-all cursor-pointer ${!collapsed.preview ? "bg-surface-border text-white font-medium shadow-xs" : "text-gray-400 hover:text-gray-200"}`}
              title="Toggle Visual Output Panel"
            >
              Preview
            </button>
            {(collapsed.template || collapsed.data || collapsed.preview) && (
              <>
                <div className="w-px h-3.5 bg-surface-border/60 mx-1.5" />
                <button
                  onClick={expandAllPanels}
                  className="text-[10px] sm:text-xs px-2.5 py-1 text-accent hover:text-white rounded-md transition-colors cursor-pointer flex items-center gap-1 font-semibold"
                  title="Expand all panels"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
                  All
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {error && (
        <div className="bg-error/10 border border-error text-error px-4 py-3 rounded-lg flex items-center gap-3">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          {error}
        </div>
      )}

      {/* Main Workspace with Collapsible Panels */}
      <main className="flex flex-col lg:flex-row gap-6 w-full h-auto lg:flex-1 lg:h-0 lg:overflow-hidden items-stretch max-w-full">
        
        {/* Collapsed EJS Template tab */}
        {collapsed.template && (
          <div 
            onClick={() => togglePanel("template")}
            className="w-full lg:w-12 h-12 lg:h-full bg-surface/40 hover:bg-surface-border/40 border border-surface-border rounded-xl flex flex-row lg:flex-col items-center py-0 lg:py-5 px-4 lg:px-0 cursor-pointer transition-all duration-300 group text-gray-400 hover:text-white select-none shrink-0"
            title="Expand Template"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="mr-3 lg:mr-0 mb-0 lg:mb-8 group-hover:scale-110 transition-transform text-accent"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
            <div className="font-semibold text-[10px] tracking-widest uppercase [writing-mode:horizontal-tb] lg:[writing-mode:vertical-lr] lg:rotate-180 flex items-center gap-2">
              <span className="text-accent">{templateMode === "react-email" ? "React Email" : "EJS"}</span> Template
            </div>
          </div>
        )}

        {/* Template Input Section */}
        <section className={`flex flex-col bg-surface border border-surface-border rounded-xl overflow-hidden shadow-xl min-w-0 transition-all duration-300 w-full h-[450px] min-h-[350px] shrink-0 lg:flex-1 lg:w-auto lg:h-full lg:min-h-0 lg:shrink ${collapsed.template ? "hidden" : ""}`}>
          <div className="flex items-center justify-between p-3 border-b border-surface-border bg-surface-border/30 flex-wrap gap-2">
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><path d="m10 13-2 2 2 2"/><path d="m14 17 2-2-2-2"/></svg>
                Template
              </h2>
              <div className="flex bg-background rounded-lg p-0.5 border border-surface-border">
                <button
                  onClick={() => setTemplateMode("ejs")}
                  className={`text-xs px-2.5 py-1 rounded-md transition-colors cursor-pointer ${templateMode === "ejs" ? "bg-surface text-white shadow-sm" : "text-gray-400 hover:text-gray-200"}`}
                  title="Author raw EJS/HTML, rendered with the ejs package"
                >
                  EJS
                </button>
                <button
                  onClick={() => setTemplateMode("react-email")}
                  className={`text-xs px-2.5 py-1 rounded-md transition-colors cursor-pointer ${templateMode === "react-email" ? "bg-surface text-white shadow-sm" : "text-gray-400 hover:text-gray-200"}`}
                  title="Author TSX components using @react-email/components, rendered with @react-email/render into table-based email-safe HTML"
                >
                  React Email
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <label className="cursor-pointer text-xs bg-surface-border hover:bg-surface-border/80 px-2 py-1 rounded transition-colors text-gray-300">
                {templateMode === "react-email" ? "Upload .tsx" : "Upload .ejs"}
                <input
                  type="file"
                  accept={templateMode === "react-email" ? ".tsx,.jsx,.txt" : ".ejs,.txt,.html"}
                  className="hidden"
                  onChange={(e) => handleFileUpload(e, templateMode === "react-email" ? setReactEmailCode : setTemplate)}
                />
              </label>
              <div className="h-4 w-px bg-surface-border/60 mx-1" />
              <button
                onClick={() => focusPanel("template")}
                title="Focus Template Panel (Full Screen)"
                className="p-1 hover:bg-surface-border/50 text-gray-400 hover:text-white rounded transition-colors cursor-pointer"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>
              </button>
              <button
                onClick={() => togglePanel("template")}
                title="Collapse Panel"
                className="p-1 hover:bg-surface-border/50 text-gray-400 hover:text-white rounded transition-colors cursor-pointer"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
              </button>
            </div>
          </div>
          <div className="flex-1 relative overflow-hidden">
            {templateMode === "react-email" ? (
              <Editor
                height="100%"
                language="typescript"
                theme="vs-dark"
                value={reactEmailCode}
                onChange={(val) => setReactEmailCode(val || "")}
                onMount={(editor) => setEjsEditor(editor)}
                options={editorOptions}
                loading={editorLoadingPlaceholder}
              />
            ) : (
              <Editor
                height="100%"
                language="html"
                theme="vs-dark"
                value={template}
                onChange={(val) => setTemplate(val || "")}
                onMount={(editor) => setEjsEditor(editor)}
                options={editorOptions}
                loading={editorLoadingPlaceholder}
              />
            )}
          </div>
        </section>

        {/* Collapsed JSON Data tab */}
        {collapsed.data && (
          <div 
            onClick={() => togglePanel("data")}
            className="w-full lg:w-12 h-12 lg:h-full bg-surface/40 hover:bg-surface-border/40 border border-surface-border rounded-xl flex flex-row lg:flex-col items-center py-0 lg:py-5 px-4 lg:px-0 cursor-pointer transition-all duration-300 group text-gray-400 hover:text-white select-none shrink-0"
            title="Expand JSON Data"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="mr-3 lg:mr-0 mb-0 lg:mb-8 group-hover:scale-110 transition-transform text-accent"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
            <div className="font-semibold text-[10px] tracking-widest uppercase [writing-mode:horizontal-tb] lg:[writing-mode:vertical-lr] lg:rotate-180 flex items-center gap-2">
              <span className="text-accent">JSON</span> Mock Data
            </div>
          </div>
        )}

        {/* JSON Data Section */}
        <section className={`flex flex-col bg-surface border border-surface-border rounded-xl overflow-hidden shadow-xl min-w-0 transition-all duration-300 w-full h-[450px] min-h-[350px] shrink-0 lg:flex-1 lg:w-auto lg:h-full lg:min-h-0 lg:shrink ${collapsed.data ? "hidden" : ""}`}>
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
                onClick={handleSmartMockGenerate}
                className="text-xs bg-accent/15 border border-accent/40 text-accent hover:bg-accent/25 px-2.5 py-1 rounded transition-all flex items-center gap-1 font-semibold cursor-pointer shadow-xs"
                title="🪄 Auto-generate nested mock data based on the variables in EJS editor!"
              >
                <span>🪄</span> Smart Mock
              </button>
              <button
                onClick={() => setIsMockHelperOpen(!isMockHelperOpen)}
                className={`text-xs px-2.5 py-1 rounded transition-colors cursor-pointer ${isMockHelperOpen ? "bg-surface-border text-white font-medium" : "bg-surface-border/40 text-gray-400 hover:text-white"}`}
                title="Toggle EJS variables dictionary and Faker preset library sidebar"
              >
                Mock Helper
              </button>
              <button 
                onClick={handleFormatJson}
                className="text-xs bg-surface-border hover:bg-surface-border/80 px-2 py-1 rounded transition-colors text-gray-300 cursor-pointer"
              >
                Format
              </button>
              <label className="cursor-pointer text-xs bg-surface-border hover:bg-surface-border/80 px-2 py-1 rounded transition-colors text-gray-300">
                Upload .json
                <input type="file" accept=".json,.txt" className="hidden" onChange={(e) => handleFileUpload(e, setData)} />
              </label>
              <div className="h-4 w-px bg-surface-border/60 mx-1" />
              <button
                onClick={() => focusPanel("data")}
                title="Focus JSON Panel (Full Screen)"
                className="p-1 hover:bg-surface-border/50 text-gray-400 hover:text-white rounded transition-colors cursor-pointer"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>
              </button>
              <button
                onClick={() => togglePanel("data")}
                title="Collapse Panel"
                className="p-1 hover:bg-surface-border/50 text-gray-400 hover:text-white rounded transition-colors cursor-pointer"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
              </button>
            </div>
          </div>

          <div className="flex-1 flex overflow-hidden relative">
            {/* Editor Container */}
            <div className="flex-1 relative overflow-hidden h-full">
              <Editor
                height="100%"
                language="json"
                theme="vs-dark"
                value={data}
                onChange={(val) => setData(val || "")}
                onMount={handleJsonEditorMount}
                options={editorOptions}
                loading={editorLoadingPlaceholder}
              />
            </div>

            {/* Collapsible Interactive Smart Mock Sidebar */}
            {isMockHelperOpen && (
              <div className="w-64 border-l border-surface-border bg-background/40 flex flex-col h-full overflow-y-auto shrink-0 select-none animate-in slide-in-from-right duration-200">
                <div className="p-3.5 border-b border-surface-border bg-surface-border/20 flex flex-col gap-1">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-accent flex items-center gap-1.5">
                    <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>
                    Smart Mocking helper
                  </h3>
                  <p className="text-[10px] text-gray-400">Click EJS tags or custom presets to copy them directly to clipboard!</p>
                </div>

                {/* Detected variables row */}
                <div className="p-3.5 border-b border-surface-border flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-gray-300 uppercase tracking-wider">Detected EJS tags</span>
                    <span className="bg-accent/10 border border-accent/25 text-accent text-[9px] px-1.5 py-0.5 rounded-full font-semibold">
                      {detectedVars.length + detectedLoops.length} active
                    </span>
                  </div>
                  
                  {detectedVars.length === 0 && detectedLoops.length === 0 ? (
                    <div className="text-[11px] text-gray-500 italic py-2 text-center">No EJS tags detected. Add some to get auto-mocks!</div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {/* Loops detected */}
                      {detectedLoops.map((loop) => (
                        <div key={loop.array} className="flex flex-col gap-1 border border-dashed border-accent/25 p-2 rounded-lg bg-accent/5">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold text-accent">🔁 Array Loop</span>
                          </div>
                          <span 
                            onClick={() => triggerCopyNotice(`"${loop.array}": []`)}
                            className="text-xs font-mono text-gray-300 hover:text-white cursor-pointer bg-background/50 hover:bg-background px-1.5 py-1 rounded border border-surface-border/50 truncate flex items-center justify-between group"
                            title="Click to copy array setup template"
                          >
                            <span>{loop.array}[]</span>
                            <span className="text-[9px] text-gray-500 opacity-0 group-hover:opacity-100 transition-opacity">Copy</span>
                          </span>
                        </div>
                      ))}

                      {/* Variables detected */}
                      {detectedVars.map((v) => {
                        const isLoopItem = detectedLoops.some(l => v.startsWith(l.item + "."));
                        if (isLoopItem) return null; // Already grouped inside array layout
                        return (
                          <span
                            key={v}
                            onClick={() => triggerCopyNotice(`"${v}": "${getMockValue(v.split(".").pop() || "", 1)}"`)}
                            className="text-xs font-mono text-gray-300 hover:text-white cursor-pointer bg-surface-border/20 hover:bg-surface-border/40 px-2 py-1.5 rounded truncate flex items-center justify-between group border border-surface-border/30"
                            title={`Click to copy: "${v}": "${getMockValue(v.split(".").pop() || "", 1)}"`}
                          >
                            <span>{v}</span>
                            <span className="text-[9px] text-accent opacity-0 group-hover:opacity-100 transition-opacity">Copy Tag</span>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Faker presets row */}
                <div className="p-3.5 flex flex-col gap-2.5">
                  <span className="text-[11px] font-bold text-gray-300 uppercase tracking-wider">Faker Mocks Presets</span>
                  <div className="flex flex-col gap-2">
                    {fakerPresetsList.map((preset) => (
                      <div 
                        key={preset.label}
                        onClick={() => triggerCopyNotice(preset.value)}
                        className="p-2 border border-surface-border/60 hover:border-accent/40 rounded-lg bg-surface-border/10 hover:bg-surface-border/25 cursor-pointer flex flex-col gap-1 transition-all group"
                      >
                        <span className="text-[11px] font-semibold text-gray-300 group-hover:text-accent flex items-center justify-between">
                          <span>{preset.label}</span>
                          <span className="text-[9px] text-gray-500 opacity-0 group-hover:opacity-100 transition-opacity">Copy</span>
                        </span>
                        <code className="text-[10px] font-mono text-gray-400 bg-background/50 p-1 rounded truncate border border-surface-border/20">{preset.value}</code>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Success Clipboard Float Toast */}
                {copysuccess && (
                  <div className="fixed bottom-10 right-10 bg-success/90 border border-success backdrop-blur-md text-white text-xs py-2 px-3 rounded-lg shadow-xl flex items-center gap-1.5 z-50 animate-in fade-in slide-in-from-bottom duration-150">
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
                    <span>Copied <b>{copysuccess.length > 25 ? copysuccess.substring(0, 25) + "..." : copysuccess}</b>!</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Collapsed Visual Output tab */}
        {collapsed.preview && (
          <div 
            onClick={() => togglePanel("preview")}
            className="w-full lg:w-12 h-12 lg:h-full bg-surface/40 hover:bg-surface-border/40 border border-surface-border rounded-xl flex flex-row lg:flex-col items-center py-0 lg:py-5 px-4 lg:px-0 cursor-pointer transition-all duration-300 group text-gray-400 hover:text-white select-none shrink-0"
            title="Expand Visual Output"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="mr-3 lg:mr-0 mb-0 lg:mb-8 group-hover:scale-110 transition-transform text-accent"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
            <div className="font-semibold text-[10px] tracking-widest uppercase [writing-mode:horizontal-tb] lg:[writing-mode:vertical-lr] lg:rotate-180 flex items-center gap-2">
              <span className="text-accent">Visual</span> Output
            </div>
          </div>
        )}

        {/* Output Preview Section */}
        <section className={`flex flex-col bg-surface border border-surface-border rounded-xl overflow-hidden shadow-xl min-w-0 transition-all duration-300 w-full h-[450px] min-h-[350px] shrink-0 lg:flex-1 lg:w-auto lg:h-full lg:min-h-0 lg:shrink ${collapsed.preview ? "hidden" : ""}`}>
          <div className="flex items-center justify-between p-3 border-b border-surface-border bg-surface-border/30">
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent"><path d="M2 12h4l3-9 5 18 3-9h5"/></svg>
              Output
              {templateMode === "react-email" ? (
                <span
                  className="bg-purple-500/15 border border-purple-500/40 text-purple-400 text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wide"
                  title="Rendered with @react-email/render into table-based, inline-styled markup built for email clients"
                >
                  React Email
                </span>
              ) : emailMode && (
                <span
                  className="bg-amber-500/15 border border-amber-500/40 text-amber-400 text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wide"
                  title="This output is compiled with scripts stripped and CSS inlined for email client compatibility"
                >
                  Email Safe
                </span>
              )}
            </h2>
            <div className="flex items-center gap-2">
              <div className="flex bg-background rounded-lg p-0.5 border border-surface-border">
                <button
                  onClick={() => setViewMode("visual")}
                  className={`text-xs px-3 py-1 rounded-md transition-colors cursor-pointer ${viewMode === "visual" ? "bg-surface text-white shadow-sm" : "text-gray-400 hover:text-gray-200"}`}
                >
                  Visual
                </button>
                <button
                  onClick={() => setViewMode("raw")}
                  className={`text-xs px-3 py-1 rounded-md transition-colors cursor-pointer ${viewMode === "raw" ? "bg-surface text-white shadow-sm" : "text-gray-400 hover:text-gray-200"}`}
                >
                  Raw HTML
                </button>
              </div>
              <button 
                onClick={handleCopyOutput}
                title="Copy Output"
                className="p-1.5 text-gray-400 hover:text-white bg-surface-border hover:bg-surface-border/80 rounded transition-colors cursor-pointer"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
              </button>
              <button 
                onClick={handleOpenNewTab}
                title="Open in new tab"
                className="p-1.5 text-gray-400 hover:text-white bg-surface-border hover:bg-surface-border/80 rounded transition-colors cursor-pointer"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
              </button>
              <div className="h-4 w-px bg-surface-border/60 mx-1" />
              <button
                onClick={() => focusPanel("preview")}
                title="Focus Preview Panel (Full Screen)"
                className="p-1 hover:bg-surface-border/50 text-gray-400 hover:text-white rounded transition-colors cursor-pointer"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>
              </button>
              <button
                onClick={() => togglePanel("preview")}
                title="Collapse Panel"
                className="p-1 hover:bg-surface-border/50 text-gray-400 hover:text-white rounded transition-colors cursor-pointer"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
              </button>
            </div>
          </div>
          <div className="flex-1 relative bg-white dark:bg-gray-100">
            <iframe
              ref={iframeRef}
              title="Output Preview"
              sandbox="allow-scripts allow-same-origin"
              className={`absolute inset-0 w-full h-full border-0 ${viewMode !== "visual" ? "hidden" : ""}`}
            />
            <textarea
              readOnly
              value={htmlOutput}
              className={`absolute inset-0 w-full h-full p-4 bg-[#1e1e1e] text-[#d4d4d4] outline-none resize-none font-mono text-sm ${viewMode !== "raw" ? "hidden" : ""}`}
            />
            {!htmlOutput && (
              <div className="absolute inset-0 flex items-center justify-center text-gray-400 bg-background/90 text-sm">
                Compile to see preview
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
