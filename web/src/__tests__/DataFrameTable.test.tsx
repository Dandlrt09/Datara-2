import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import DataFrameTable, { buildCsv } from "../components/DataFrameTable";

describe("buildCsv", () => {
  it("prepends a UTF-8 BOM and joins lines with \\n", () => {
    const csv = buildCsv(["a", "b"], [["1", "2"]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1)).toBe("a,b\n1,2\n");
    expect(csv.includes("\r")).toBe(false);
  });

  it("quotes fields containing commas", () => {
    const csv = buildCsv(["col"], [["x,y"]]);
    expect(csv).toBe("\uFEFFcol\n\"x,y\"\n");
  });

  it("doubles embedded quotes inside quoted fields", () => {
    const csv = buildCsv(["col"], [['a"b']]);
    expect(csv).toBe("\uFEFFcol\n\"a\"\"b\"\n");
  });

  it("quotes fields containing newlines", () => {
    const csv = buildCsv(["col"], [["line1\nline2"]]);
    expect(csv).toBe("\uFEFFcol\n\"line1\nline2\"\n");
  });

  it("renders null/undefined cells as empty fields", () => {
    const csv = buildCsv(["a", "b"], [[null, undefined]]);
    expect(csv).toBe("\uFEFFa,b\n,\n");
  });
});

describe("DataFrameTable display", () => {
  it("renders an empty state when there are no rows", () => {
    render(<DataFrameTable columns={["a", "b"]} rows={[]} />);
    expect(screen.getByText("Sin resultados")).toBeTruthy();
    // Header stays visible so the columns are still informative.
    expect(screen.getByText("a")).toBeTruthy();
  });

  it("shows the truncation notice when totalRows exceeds the captured rows", () => {
    const rows = Array.from({ length: 20 }, (_, i) => [i]);
    render(<DataFrameTable columns={["n"]} rows={rows} totalRows={25} />);
    expect(
      screen.getByText("Mostrando las primeras 20 de 25 filas."),
    ).toBeTruthy();
  });

  it("shows no notice when totalRows equals the captured rows", () => {
    const rows = Array.from({ length: 20 }, (_, i) => [i]);
    render(<DataFrameTable columns={["n"]} rows={rows} totalRows={20} />);
    expect(screen.queryByText(/Mostrando las primeras/)).toBeNull();
  });

  it("shows no notice for a legacy artifact without totalRows", () => {
    render(<DataFrameTable columns={["n"]} rows={[[1], [2]]} />);
    expect(screen.queryByText(/Mostrando las primeras/)).toBeNull();
  });

  it("formats numeric cells with Spanish separators", () => {
    render(<DataFrameTable columns={["monto"]} rows={[[1234.5]]} />);
    expect(screen.getByText("1.234,5")).toBeTruthy();
  });

  it("marks a numeric column for the board's right-aligned mono treatment", () => {
    render(
      <DataFrameTable
        columns={["region", "monto"]}
        rows={[
          ["Centro", 1284930.55],
          ["Litoral", 908117],
        ]}
      />,
    );
    // The board draws its amount column with `class="num"` and leaves the text
    // column alone (01-shell-and-chat.html).
    expect(screen.getByText("monto").className).toContain("d-table-num");
    expect(screen.getByText("1.284.930,55").className).toContain("d-table-num");
    expect(screen.getByText("region").className).not.toContain("d-table-num");
    expect(screen.getByText("Centro").className).not.toContain("d-table-num");
  });

  it("keeps a mixed column, and a column with no evidence, out of the numeric treatment", () => {
    render(<DataFrameTable columns={["v", "w"]} rows={[[1, null], ["n/d", null]]} />);
    expect(screen.getByText("v").className).not.toContain("d-table-num");
    // All cells null: unknown is not numeric.
    expect(screen.getByText("w").className).not.toContain("d-table-num");
  });
});

describe("DataFrameTable expand affordance", () => {
  it("renders only Descargar CSV when no expand handler is passed", () => {
    render(<DataFrameTable columns={["n"]} rows={[[1]]} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["Descargar CSV"]);
    expect(screen.queryByText("Expandir")).toBeNull();
  });

  it("renders Expandir and calls onExpand when provided", () => {
    const onExpand = vi.fn();
    render(<DataFrameTable columns={["n"]} rows={[[1]]} onExpand={onExpand} />);
    const expand = screen.getByRole("button", {
      name: "Expandir la tabla a todo el ancho",
    });
    fireEvent.click(expand);
    expect(onExpand).toHaveBeenCalledTimes(1);
  });
});

describe("DataFrameTable CSV download", () => {
  const createObjectURL = vi.fn((_blob: Blob) => "blob:mock-url");
  const revokeObjectURL = vi.fn();
  let clickSpy: ReturnType<typeof vi.spyOn>;

  // jsdom's FileReader.readAsText strips the BOM, so read the raw bytes and
  // assert the UTF-8 BOM explicitly before decoding the rest.
  function readBlobBytes(blob: Blob): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
  }

  async function readBlobText(blob: Blob): Promise<string> {
    const bytes = await readBlobBytes(blob);
    // UTF-8 BOM: EF BB BF
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }

  beforeEach(() => {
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
  });

  it("downloads the visible (sorted) rows as datara-tabla.csv", async () => {
    render(
      <DataFrameTable
        columns={["ciudad", "ventas"]}
        rows={[
          ["Rosario", 20],
          ["Córdoba", 10],
        ]}
      />,
    );

    // Sort by first column ascending: Córdoba must come first in the CSV.
    fireEvent.click(screen.getByText(/ciudad/));
    fireEvent.click(screen.getByText("Descargar CSV"));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0];
    expect(blob.type).toContain("text/csv");

    expect(await readBlobText(blob)).toBe(
      "ciudad,ventas\nCórdoba,10\nRosario,20\n",
    );

    const anchor = clickSpy.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download).toBe("datara-tabla.csv");
    expect(anchor.href).toBe("blob:mock-url");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
  });

  it("exports the raw order when no sort is active", async () => {
    render(
      <DataFrameTable columns={["x"]} rows={[[2], [1]]} />,
    );

    fireEvent.click(screen.getByText("Descargar CSV"));
    const blob = createObjectURL.mock.calls[0][0];
    expect(await readBlobText(blob)).toBe("x\n2\n1\n");
  });
});

describe("DataFrameTable desktop save (S8/H10)", () => {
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

  afterEach(() => {
    delete (window as ShellWindow).pywebview;
  });

  it("hands the CSV bytes and datara-tabla.csv to the shell and confirms the path", async () => {
    const save = vi.fn(async (_name: string, _data: string) => ({
      status: "saved",
      path: "/home/ana/datara-tabla.csv",
    }));
    installShell(save);

    render(<DataFrameTable columns={["ciudad", "ventas"]} rows={[["Rosario", 20]]} />);
    fireEvent.click(screen.getByText("Descargar CSV"));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [name, encoded] = save.mock.calls[0];
    expect(name).toBe("datara-tabla.csv");
    const csv = buildCsv(["ciudad", "ventas"], [["Rosario", 20]]);
    expect(decodeBase64(encoded)).toEqual(
      Array.from(new TextEncoder().encode(csv)),
    );
    await screen.findByText(/\/home\/ana\/datara-tabla\.csv/);
  });

  it("stays silent when the save dialog is cancelled", async () => {
    const save = vi.fn(async () => ({ status: "cancelled" }));
    installShell(save);

    render(<DataFrameTable columns={["x"]} rows={[[1]]} />);
    fireEvent.click(screen.getByText("Descargar CSV"));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("announces a failed write instead of pretending the file exists", async () => {
    installShell(async () => ({ status: "failed" }));

    render(<DataFrameTable columns={["x"]} rows={[[1]]} />);
    fireEvent.click(screen.getByText("Descargar CSV"));

    expect((await screen.findByRole("alert")).textContent).toMatch(
      /No se pudo guardar/,
    );
  });

  it("renders the same alert when the bridge throws instead of resolving", async () => {
    // `saveDownload` is awaited directly, so a bridge whose property access
    // throws (instead of answering) used to reject with no alert at all. The
    // rejection must land on the same failure line a resolved `failed` shows.
    Object.defineProperty(window, "pywebview", {
      configurable: true,
      get() {
        throw new Error("bridge exploded");
      },
    });

    render(<DataFrameTable columns={["x"]} rows={[[1]]} />);
    fireEvent.click(screen.getByText("Descargar CSV"));

    expect((await screen.findByRole("alert")).textContent).toMatch(
      /No se pudo guardar/,
    );
  });
});
