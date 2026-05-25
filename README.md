SRS: EJS Playground (Short Version)
1. Purpose
A lightweight, single-page web application to instantly compile Embedded JavaScript (EJS) templates against JSON data and preview the resulting HTML output in real-time.

2. Functional Requirements
Inputs: Accept EJS templates and JSON data via direct text editor input or file uploads (.ejs, .json, .txt).
Processing: Compile the provided EJS template with the parsed JSON data upon user request (Button or Ctrl+Enter).
JSON Handling: Validate JSON data in real-time and provide an auto-format feature.
Outputs:
Render the compiled HTML visually within a sandboxed iframe.
Provide a toggle to view the raw HTML source code.
Allow users to copy the output or open it in a new tab.
3. Non-Functional Requirements
Security: Enforce a 5MB payload limit on uploads to prevent DoS attacks. Use a sandboxed iframe for previews to prevent XSS.
Performance: Provide near-instantaneous compilation responses (<500ms).
Usability: Deliver a responsive, dark-themed UI that clearly distinguishes between template input, data input, and compilation output.
