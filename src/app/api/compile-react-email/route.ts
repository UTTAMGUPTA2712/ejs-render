import { NextRequest, NextResponse } from "next/server";
import vm from "node:vm";
import { transform } from "esbuild";
import * as React from "react";
import * as ReactJsxRuntime from "react/jsx-runtime";
import * as ReactJsxDevRuntime from "react/jsx-dev-runtime";
import * as ReactEmailComponents from "@react-email/components";
import { render } from "@react-email/render";

const MAX_PAYLOAD_SIZE = 5 * 1024 * 1024; // 5MB
const EXECUTION_TIMEOUT_MS = 4000;

// React Email templates are authored as real TSX components, which means "compiling"
// one inherently means executing arbitrary JS server-side. We can't eliminate that risk,
// only bound it: transpile with esbuild, run the result in a fresh vm context with no
// Node globals, and only let it `require()` the handful of modules it actually needs —
// never fs/net/child_process or anything else that would reach outside the sandbox.
const ALLOWED_MODULES: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": ReactJsxRuntime,
  "react/jsx-dev-runtime": ReactJsxDevRuntime,
  "@react-email/components": ReactEmailComponents,
};

function sandboxedRequire(specifier: string) {
  if (Object.prototype.hasOwnProperty.call(ALLOWED_MODULES, specifier)) {
    return ALLOWED_MODULES[specifier];
  }
  throw new Error(
    `"${specifier}" is not available here. React Email templates may only import from "react" and "@react-email/components".`
  );
}

export async function POST(req: NextRequest) {
  try {
    const contentLength = req.headers.get("content-length");
    if (contentLength && parseInt(contentLength, 10) > MAX_PAYLOAD_SIZE) {
      return NextResponse.json({ error: "Payload too large. Maximum size is 5MB." }, { status: 413 });
    }

    const { template, data } = await req.json();

    if (typeof template !== "string") {
      return NextResponse.json({ error: "Invalid template format" }, { status: 400 });
    }

    let parsedData: Record<string, unknown> = {};
    if (data) {
      if (typeof data === "string") {
        try {
          parsedData = JSON.parse(data);
        } catch {
          return NextResponse.json({ error: "Invalid JSON data" }, { status: 400 });
        }
      } else if (typeof data === "object") {
        parsedData = data;
      }
    }

    let compiled: string;
    try {
      const result = await transform(template, {
        loader: "tsx",
        format: "cjs",
        target: "node18",
        jsx: "automatic",
        jsxImportSource: "react",
      });
      compiled = result.code;
    } catch (err: any) {
      return NextResponse.json({ error: `JSX/TSX syntax error: ${err.message || err}` }, { status: 400 });
    }

    // Calling the component is user code too (it can loop, recurse, whatever) — it has
    // to run under the same timeout as the module body, not after it, or a synchronous
    // `while (true) {}` in the component blocks the entire (single-threaded) server with
    // no way back short of killing the process. So the invocation is appended to the same
    // script and shares the one `runInContext` timeout budget, instead of being called
    // separately from host code once the "safe" part is done.
    const sandboxModule: { exports: any } = { exports: {} };
    const sandbox = {
      module: sandboxModule,
      exports: sandboxModule.exports,
      require: sandboxedRequire,
      __props: parsedData,
      __result: undefined as unknown,
    };
    const context = vm.createContext(sandbox);

    const invocation = `
;(function () {
  var __Component = (module.exports && module.exports.default) || module.exports;
  if (typeof __Component !== "function") {
    throw new Error("The template must have a default export that is a React component function, e.g. \`export default function Email(props) { ... }\`.");
  }
  __result = __Component(__props);
})();
`;

    try {
      const script = new vm.Script(compiled + "\n" + invocation, { filename: "react-email-template.tsx" });
      script.runInContext(context, { timeout: EXECUTION_TIMEOUT_MS });
    } catch (err: any) {
      return NextResponse.json({ error: `Failed to render template: ${err.message || err}` }, { status: 400 });
    }

    const html = await render(sandbox.__result as React.ReactElement, { pretty: true });

    return NextResponse.json({ html });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to compile React Email template" }, { status: 500 });
  }
}
