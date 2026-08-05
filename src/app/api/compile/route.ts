import { NextRequest, NextResponse } from "next/server";
import ejs from "ejs";
import juice from "juice";

const MAX_PAYLOAD_SIZE = 5 * 1024 * 1024; // 5MB

// Most email clients (Outlook, Gmail, etc.) strip <script> tags entirely and either
// ignore <style>/external CSS or only support a limited subset of it. Email mode makes
// the output safe for inboxes by dropping scripts and inlining CSS onto each element,
// while keeping @media queries in a <style> block for clients that do support them.
function compileForEmail(html: string): string {
  const withoutScripts = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  return juice(withoutScripts, { preserveMediaQueries: true, removeStyleTags: true });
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

    let parsedData = {};
    if (data) {
      if (typeof data === "string") {
        try {
          parsedData = JSON.parse(data);
        } catch (e) {
          return NextResponse.json({ error: "Invalid JSON data" }, { status: 400 });
        }
      } else if (typeof data === "object") {
        parsedData = data;
      }
    }

    const html = ejs.render(template, parsedData);
    // Always compute the email-safe rendering alongside the normal one, so the
    // "email format" view is available right after every compile without a
    // separate pre-compile toggle to remember to flip on first.
    const emailHtml = compileForEmail(html);

    return NextResponse.json({ html, emailHtml });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to compile template" }, { status: 500 });
  }
}
