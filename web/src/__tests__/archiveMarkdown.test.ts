import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  archiveToMarkdown,
  archiveMarkdownFilename,
  downloadTextFile,
} from "../lib/archiveMarkdown";

const FULL_PAYLOAD = {
  session: { title: "Análisis Q3" },
  message_count: 2,
  files: [{ filename: "ventas.csv", format: "csv", row_count: 1000 }],
  messages: [
    { role: "user", content_text: "¿Cuál fue el margen?" },
    {
      role: "assistant",
      content_text: "El margen fue del 20%.",
      code: "df = df.groupby('region').sum()",
      artifacts: [
        {
          kind: "table",
          name: "df_resumen",
          payload: {
            columns: ["región", "margen"],
            rows: [
              ["a|b", 0.2],
              ["c\nd", 0.3],
            ],
            total_rows: 5,
          },
        },
        { kind: "figure", name: "fig", payload: {} },
        { kind: "text", name: "out", payload: { text: "stdout line" } },
      ],
    },
  ],
};

describe("archiveToMarkdown", () => {
  it("renders heading, metadata, files and the conversation", () => {
    const md = archiveToMarkdown("Margen por región", FULL_PAYLOAD);

    expect(md).toContain("# Margen por región");
    expect(md).toContain("Análisis Q3 · 2 mensajes");
    expect(md).toContain("## Archivos");
    expect(md).toContain("- ventas.csv (csv, 1000 filas)");
    expect(md).toContain("## Conversación");
    expect(md).toContain("### Usuario");
    expect(md).toContain("¿Cuál fue el margen?");
    expect(md).toContain("### Asistente");
    expect(md).toContain("El margen fue del 20%.");
  });

  it("fences assistant code as python", () => {
    const md = archiveToMarkdown("X", FULL_PAYLOAD);
    expect(md).toContain("```python");
    expect(md).toContain("df = df.groupby('region').sum()");
  });

  it("renders a table artifact with escaped pipes and newlines", () => {
    const md = archiveToMarkdown("X", FULL_PAYLOAD);
    expect(md).toContain("| región | margen |");
    expect(md).toContain("a\\|b");
    expect(md).toContain("c<br>d");
  });

  it("shows the total_rows note only when the table is truncated", () => {
    const md = archiveToMarkdown("X", FULL_PAYLOAD);
    expect(md).toContain("_Mostrando 2 de 5 filas._");
  });

  it("renders figure and text artifacts", () => {
    const md = archiveToMarkdown("X", FULL_PAYLOAD);
    expect(md).toContain("_[Gráfico]_");
    expect(md).toContain("stdout line");
  });

  it("never throws on malformed or empty payloads", () => {
    expect(() => archiveToMarkdown("X", null)).not.toThrow();
    expect(() => archiveToMarkdown("X", "not-an-object")).not.toThrow();
    expect(() => archiveToMarkdown("X", 42)).not.toThrow();
    expect(() => archiveToMarkdown("X", [])).not.toThrow();
    expect(() =>
      archiveToMarkdown("X", { files: "nope", messages: 7, session: 5 }),
    ).not.toThrow();

    // A non-object payload degrades to just the heading.
    expect(archiveToMarkdown("Solo título", null)).toBe("# Solo título\n");
  });

  it("skips malformed entries instead of rendering [object Object]", () => {
    const md = archiveToMarkdown("X", {
      files: [null, { format: "csv" }, { filename: "ok.csv" }],
      messages: [null, { role: "user" }],
    });
    expect(md).toContain("- ok.csv");
    expect(md).not.toContain("[object Object]");
  });
});

describe("archiveMarkdownFilename", () => {
  it("strips path separators and appends .md", () => {
    expect(archiveMarkdownFilename("a/b\\c:d")).toBe("a-b-c-d.md");
  });

  it("falls back to a neutral base when the name is empty", () => {
    expect(archiveMarkdownFilename("   ")).toBe("analisis.md");
  });

  it("strips trailing dots", () => {
    expect(archiveMarkdownFilename("informe...")).toBe("informe.md");
  });
});

describe("downloadTextFile desktop save (S8/H10)", () => {
  interface ShellSaveResult {
    status?: string;
    path?: string | null;
  }

  interface ShellWindow extends Window {
    pywebview?: {
      api?: {
        save_file_bytes?: (
          name: string,
          data: string,
        ) => Promise<ShellSaveResult>;
      };
    };
  }

  function installShell(
    save: (name: string, data: string) => Promise<ShellSaveResult>,
  ): void {
    (window as ShellWindow).pywebview = { api: { save_file_bytes: save } };
  }

  function decodeBase64(encoded: string): number[] {
    const binary = atob(encoded);
    return Array.from(binary, (char) => char.charCodeAt(0));
  }

  const createObjectURL = vi.fn(() => "blob:mock-url");
  const revokeObjectURL = vi.fn();
  let clickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    delete (window as ShellWindow).pywebview;
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    Object.defineProperty(URL, "createObjectURL", {
      value: createObjectURL,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: revokeObjectURL,
      configurable: true,
      writable: true,
    });
    clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
  });

  afterEach(() => {
    clickSpy.mockRestore();
    delete (window as ShellWindow).pywebview;
  });

  it("keeps the browser anchor download in a tab", async () => {
    await expect(downloadTextFile("# Analisis", "analisis.md")).resolves.toEqual(
      { status: "browser" },
    );

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const anchor = clickSpy.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download).toBe("analisis.md");
    expect(anchor.href).toBe("blob:mock-url");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
  });

  it("hands the Markdown bytes and the file name to the shell", async () => {
    const save = vi.fn(async (_name: string, _data: string) => ({
      status: "saved",
      path: "/home/ana/analisis.md",
    }));
    installShell(save);
    const text = "# Analisis\n\nhola";

    await expect(downloadTextFile(text, "analisis.md")).resolves.toEqual({
      status: "saved",
      path: "/home/ana/analisis.md",
    });

    const [name, encoded] = save.mock.calls[0];
    expect(name).toBe("analisis.md");
    expect(decodeBase64(encoded)).toEqual(
      Array.from(new TextEncoder().encode(text)),
    );
    // The browser anchor never fires when the shell owns the write.
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("stays silent when the save dialog is cancelled", async () => {
    installShell(async () => ({ status: "cancelled" }));

    await expect(downloadTextFile("x", "x.md")).resolves.toEqual({
      status: "cancelled",
    });
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("reports a failed write instead of pretending the file exists", async () => {
    installShell(async () => ({ status: "failed" }));

    await expect(downloadTextFile("x", "x.md")).resolves.toEqual({
      status: "failed",
    });
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
