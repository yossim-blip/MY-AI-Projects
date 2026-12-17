import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { javaEnv } from "./java-env.mjs";

// PowerShell names the variable "Path", Git Bash "PATH". Losing it hides every other command.
for (const key of ["Path", "PATH"]) {
  test(`javaEnv keeps the existing ${key} and adds Java first`, (t) => {
    const home = mkdtempSync(join(tmpdir(), "jdk-"));
    t.after(() => rmSync(home, { recursive: true }));
    mkdirSync(join(home, "bin"));
    writeFileSync(join(home, "bin", process.platform === "win32" ? "java.exe" : "java"), "");

    const env = javaEnv({ [key]: "existing-dir", SHELVX_JAVA_HOME: home });

    const pathKeys = Object.keys(env).filter((k) => k.toUpperCase() === "PATH");
    assert.deepEqual(pathKeys, [key]);
    assert.equal(env[key], join(home, "bin") + delimiter + "existing-dir");
  });
}
