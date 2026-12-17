import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FileRef } from "@shelvx/shared";

const m = vi.hoisted(() => ({
  prepareFile: vi.fn(), setPhoto: vi.fn(), addDocument: vi.fn(), removePhoto: vi.fn(), removeDocument: vi.fn(), readFile: vi.fn(), onError: vi.fn(),
  photo: { status: "missing" } as { status: string; url?: string },
}));
vi.mock("../inventory/InventoryProvider", async () => (await import("../test/fakeInventory")).providerMock((e) => m.onError(e)));
vi.mock("../firebase", () => ({ db: {}, storage: {}, functions: {} }));
vi.mock("./prepareFile", async (orig) => ({ ...(await orig<typeof import("./prepareFile")>()), prepareFile: m.prepareFile }));
vi.mock("./filesApi", () => ({
  setPhoto: m.setPhoto, addDocument: m.addDocument, removePhoto: m.removePhoto, removeDocument: m.removeDocument, readFile: m.readFile,
}));
vi.mock("./useFileUrl", () => ({ usePhotoUrl: () => m.photo }));

import { item } from "../test/fakeInventory";
import { initI18n } from "../i18n";
import en from "../i18n/en.json";
import { FileError } from "./prepareFile";
import { ItemDocuments } from "./ItemDocuments";
import { ItemPhoto } from "./ItemPhoto";

const user = () => userEvent.setup();
const ref = (name: string, over: Partial<FileRef> = {}): FileRef =>
  ({ path: `households/h1/items/i1/${name}`, contentType: "application/pdf", size: 2048, originalName: name, ...over });
const photoFile = new File([new Uint8Array(10)], "a.jpg", { type: "image/jpeg" });
const prepared = { blob: new Blob(["x"]), contentType: "image/jpeg", originalName: "a.jpg" };
let online = true;

beforeEach(async () => {
  Object.values(m).forEach((f) => typeof f === "function" && f.mockReset());
  m.photo = { status: "missing" };
  m.prepareFile.mockResolvedValue(prepared);
  m.setPhoto.mockResolvedValue(undefined);
  m.addDocument.mockResolvedValue(undefined);
  localStorage.clear();
  await initI18n();
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  URL.createObjectURL = vi.fn(() => "blob:doc");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("photo", () => {
  test("choosing a photo prepares and uploads it, shows progress, and disables the controls meanwhile", async () => {
    let finish!: () => void;
    m.setPhoto.mockImplementation(async (_c, _id, _cur, _file, onProgress: (f: number) => void) => {
      onProgress(0.5);
      await new Promise<void>((r) => { finish = r; });
    });
    render(<ItemPhoto item={item("i1") as never} />);
    await user().upload(screen.getByLabelText(en.files.photo.choose), photoFile);
    expect(await screen.findByText("Uploading… 50%")).toBeInTheDocument();
    expect(screen.getByLabelText(en.files.photo.choose)).toBeDisabled();
    expect(m.prepareFile).toHaveBeenCalledWith(photoFile, "photo");
    expect(m.setPhoto).toHaveBeenCalledWith(expect.objectContaining({ householdId: "h1" }), "i1", null, prepared, expect.any(Function), expect.any(Function));
    finish();
    await waitFor(() => expect(screen.getByLabelText(en.files.photo.choose)).toBeEnabled());
    expect(screen.queryByText(/Uploading/)).toBeNull();
  });
  test("an existing photo is shown with a description, and the add control becomes 'Replace photo'", () => {
    m.photo = { status: "ready", url: "blob:p" };
    render(<ItemPhoto item={item("i1", { name: "Drill", photo: ref("p", { contentType: "image/jpeg" }) }) as never} />);
    expect(screen.getByAltText("Photo of Drill")).toHaveAttribute("src", "blob:p");
    expect(screen.getByLabelText(en.files.photo.replace)).toBeInTheDocument();
    expect(screen.queryByLabelText(en.files.photo.choose)).toBeNull();
  });
  test("a photo that was never viewed says so while offline", () => {
    online = false;
    m.photo = { status: "offline" };
    render(<ItemPhoto item={item("i1", { photo: ref("p", { contentType: "image/jpeg" }) }) as never} />);
    expect(screen.getAllByText(en.files.photo.offline).length).toBeGreaterThan(0);
  });
  test("removing the photo asks first; Keep leaves it, Remove calls removePhoto", async () => {
    const photo = ref("p", { contentType: "image/jpeg" });
    m.photo = { status: "ready", url: "blob:p" };
    render(<ItemPhoto item={item("i1", { photo }) as never} />);
    const u = user();
    await u.click(screen.getByRole("button", { name: en.files.photo.remove }));
    await u.click(screen.getByRole("button", { name: en.files.keep }));
    expect(m.removePhoto).not.toHaveBeenCalled();
    await u.click(screen.getByRole("button", { name: en.files.photo.remove }));
    expect(screen.getByText(en.files.photo.confirmRemove)).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: en.files.confirm }));
    expect(m.removePhoto).toHaveBeenCalledWith(expect.objectContaining({ householdId: "h1" }), "i1", photo);
  });
});

describe("errors", () => {
  test.each([["prepare", "empty"], ["prepare", "unsupported"], ["prepare", "tooLarge"], ["prepare", "unreadable"],
    ["upload", "network"], ["upload", "denied"], ["upload", "unknown"]] as const)("%s error '%s' shows its own message and a second try works", async (stage, code) => {
    (stage === "prepare" ? m.prepareFile : m.setPhoto).mockRejectedValueOnce(new FileError(code));
    render(<ItemPhoto item={item("i1") as never} />);
    const u = user();
    await u.upload(screen.getByLabelText(en.files.photo.choose), photoFile);
    expect(await screen.findByRole("alert")).toHaveTextContent(en.files.error[code]);
    await u.upload(screen.getByLabelText(en.files.photo.choose), photoFile);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(m.setPhoto).toHaveBeenCalledTimes(stage === "upload" ? 2 : 1);
  });
  test("an unexpected failure shows the generic upload message", async () => {
    m.setPhoto.mockRejectedValueOnce(new Error("boom"));
    render(<ItemPhoto item={item("i1") as never} />);
    await user().upload(screen.getByLabelText(en.files.photo.choose), photoFile);
    expect(await screen.findByRole("alert")).toHaveTextContent(en.files.error.unknown);
  });
});

describe("when files cannot be added", () => {
  test("offline: add, remove and open are disabled and the reason is linked with aria-describedby", () => {
    online = false;
    m.photo = { status: "ready", url: "blob:p" };
    const pdf = ref("a.pdf");
    render(<><ItemPhoto item={item("i1", { photo: ref("p", { contentType: "image/jpeg" }) }) as never} />
      <ItemDocuments item={item("i1", { documents: [pdf] }) as never} /></>);
    for (const c of [screen.getByLabelText(en.files.photo.replace), screen.getByLabelText(en.files.documents.choose)]) {
      expect(c).toBeDisabled();
      const reason = document.getElementById(c.getAttribute("aria-describedby")!);
      expect(reason).toHaveTextContent(en.files.needsNetwork);
    }
    expect(screen.getByRole("button", { name: en.files.photo.remove })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remove a.pdf" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Open a.pdf" })).toBeDisabled();
  });
  test("an item waiting to sync cannot receive files and says why", () => {
    render(<ItemPhoto item={item("i1", { pending: true }) as never} />);
    expect(screen.getByLabelText(en.files.photo.choose)).toBeDisabled();
    expect(screen.getByText(en.files.pendingItem)).toBeInTheDocument();
  });
  test("with five documents there is no add control and the limit is explained", () => {
    render(<ItemDocuments item={item("i1", { documents: ["a", "b", "c", "d", "e"].map((n) => ref(`${n}.pdf`)) }) as never} />);
    expect(screen.queryByLabelText(en.files.documents.choose)).toBeNull();
    expect(screen.getByText("You can attach up to 5 documents. Remove one to add another.")).toBeInTheDocument();
    expect(screen.getByText("5 of 5")).toBeInTheDocument();
  });
});

describe("documents", () => {
  test("shows name, type and size; a mixed Hebrew and English name is isolated with <bdi>", () => {
    render(<ItemDocuments item={item("i1", { documents: [ref("קבלה Fridge.pdf"), ref("scan.jpg", { contentType: "image/jpeg" })] }) as never} />);
    expect(screen.getByText("קבלה Fridge.pdf").tagName).toBe("BDI");
    expect(screen.getByText(/PDF/)).toBeInTheDocument();
    expect(screen.getByText(/Image/)).toBeInTheDocument();
    expect(screen.getByText("2 of 5")).toBeInTheDocument();
  });
  test("an empty list says so and offers to add", () => {
    render(<ItemDocuments item={item("i1") as never} />);
    expect(screen.getByText(en.files.documents.empty)).toBeInTheDocument();
    expect(screen.getByLabelText(en.files.documents.choose)).toBeEnabled();
  });
  test("choosing a file prepares it as a document and adds it", async () => {
    render(<ItemDocuments item={item("i1") as never} />);
    const pdf = new File(["%PDF-1.7"], "w.pdf", { type: "application/pdf" });
    await user().upload(screen.getByLabelText(en.files.documents.choose), pdf);
    expect(m.prepareFile).toHaveBeenCalledWith(pdf, "document");
    await waitFor(() => expect(m.addDocument).toHaveBeenCalledWith(expect.objectContaining({ householdId: "h1" }), "i1", prepared, expect.any(Function), expect.any(Function)));
  });
  test("a photographed document is named with the date, since cameras call every file image.jpg", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    render(<ItemDocuments item={item("i1") as never} />);
    await user().upload(screen.getByLabelText(en.files.documents.take), new File([new Uint8Array(5)], "image.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(m.prepareFile).toHaveBeenCalled());
    expect((m.prepareFile.mock.calls[0]![0] as File).name).toBe("Document 2026-12-17.jpg");
  });
  test("the camera control appears only on touch devices", () => {
    const { unmount } = render(<ItemDocuments item={item("i1") as never} />);
    expect(screen.queryByLabelText(en.files.documents.take)).toBeNull();
    unmount();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    render(<ItemDocuments item={item("i1") as never} />);
    expect(screen.getByLabelText(en.files.documents.take)).toBeInTheDocument();
  });
  test("removing a document asks first; Keep leaves it, Remove calls removeDocument with that FileRef", async () => {
    const [a, b] = [ref("a.pdf"), ref("b.pdf")];
    render(<ItemDocuments item={item("i1", { documents: [a, b] }) as never} />);
    const u = user();
    await u.click(screen.getByRole("button", { name: "Remove b.pdf" }));
    expect(screen.getByText('Remove "b.pdf" for good? This cannot be undone.')).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: en.files.keep }));
    expect(m.removeDocument).not.toHaveBeenCalled();
    await u.click(screen.getByRole("button", { name: "Remove b.pdf" }));
    await u.click(screen.getByRole("button", { name: en.files.confirm }));
    expect(m.removeDocument).toHaveBeenCalledWith(expect.objectContaining({ householdId: "h1" }), "i1", b);
  });
  test("opening an image document loads it into a dialog with real new-tab and download links; closing revokes the URL", async () => {
    const img = ref("scan.jpg", { contentType: "image/jpeg" });
    m.readFile.mockResolvedValue(new Blob(["x"], { type: "image/jpeg" }));
    render(<ItemDocuments item={item("i1", { documents: [img] }) as never} />);
    const u = user();
    await u.click(screen.getByRole("button", { name: "Open scan.jpg" }));
    const dialog = await screen.findByRole("dialog");
    expect(m.readFile).toHaveBeenCalledWith(img);
    expect(await within(dialog).findByRole("img", { name: "scan.jpg" })).toHaveAttribute("src", "blob:doc");
    expect(within(dialog).getByRole("link", { name: en.files.documents.openNewTab })).toHaveAttribute("href", "blob:doc");
    expect(within(dialog).getByRole("link", { name: en.files.documents.openNewTab })).toHaveAttribute("target", "_blank");
    expect(within(dialog).getByRole("link", { name: en.files.documents.download })).toHaveAttribute("download", "scan.jpg");
    await u.click(within(dialog).getByRole("button", { name: en.files.documents.close }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:doc");
  });
  test("a PDF opens as links only, and a failed load shows an error", async () => {
    const pdf = ref("w.pdf");
    m.readFile.mockResolvedValueOnce(new Blob(["x"], { type: "application/pdf" })).mockRejectedValueOnce(new Error("x"));
    render(<ItemDocuments item={item("i1", { documents: [pdf] }) as never} />);
    const u = user();
    await u.click(screen.getByRole("button", { name: "Open w.pdf" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("link", { name: en.files.documents.download })).toBeInTheDocument();
    expect(within(dialog).queryByRole("img")).toBeNull();
    await u.click(within(dialog).getByRole("button", { name: en.files.documents.close }));
    await u.click(screen.getByRole("button", { name: "Open w.pdf" }));
    expect(await within(await screen.findByRole("dialog")).findByRole("alert")).toHaveTextContent(en.files.documents.loadError);
  });
});

describe("failures that surface after the upload call returned or the page was left", () => {
  const pdfFile = new File([new Uint8Array(10)], "w.pdf", { type: "application/pdf" });
  test("a refused add (the item already has five documents) is explained in the documents section, naming the problem", async () => {
    let refuse!: (e: unknown) => void;
    m.addDocument.mockImplementation(async (_c, _i, _f, _p, onRejected: (e: unknown) => void) => { refuse = onRejected; });
    render(<ItemDocuments item={item("i1", { documents: [ref("a.pdf")] }) as never} />);
    await user().upload(screen.getByLabelText(en.files.documents.choose), pdfFile);
    await waitFor(() => expect(refuse).toBeTypeOf("function"));
    act(() => refuse(new FileError("notAdded")));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.files.error.notAdded);
    expect(m.onError).not.toHaveBeenCalled();
  });
  test("a failed upload after leaving the page is reported through the global alert, not swallowed", async () => {
    let fail!: (e: unknown) => void;
    m.addDocument.mockImplementation(() => new Promise((_ok, no) => { fail = no; }));
    const { unmount } = render(<ItemDocuments item={item("i1", { documents: [] }) as never} />);
    await user().upload(screen.getByLabelText(en.files.documents.choose), pdfFile);
    await waitFor(() => expect(fail).toBeTypeOf("function"));
    unmount();
    fail(new FileError("network"));
    await waitFor(() => expect(m.onError).toHaveBeenCalledWith(expect.objectContaining({ code: "file-network" })));
  });
  test("the same for a photo", async () => {
    let fail!: (e: unknown) => void;
    m.setPhoto.mockImplementation(() => new Promise((_ok, no) => { fail = no; }));
    const { unmount } = render(<ItemPhoto item={item("i1") as never} />);
    await user().upload(screen.getByLabelText(en.files.photo.choose), photoFile);
    await waitFor(() => expect(fail).toBeTypeOf("function"));
    unmount();
    fail(new FileError("denied"));
    await waitFor(() => expect(m.onError).toHaveBeenCalledWith(expect.objectContaining({ code: "file-denied" })));
  });
});
