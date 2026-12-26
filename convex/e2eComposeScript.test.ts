// @vitest-environment node
import { describe, expect, it } from "vitest";

import { composeCall } from "../e2e/composeCall.mjs";

describe("composeCall", () => {
  const call = composeCall(
    {
      COMPOSE_PROJECT_NAME: "agribid-local",
      COMPOSE_FILE: "other.yaml",
      compose_profiles: "x",
      DOCKER_HOST: "ssh://elsewhere",
      docker_context: "elsewhere",
      PATH: "/bin",
    },
    "compose.yaml",
    ["down", "--volumes"]
  );

  it("names the throwaway project, whatever the shell says", () => {
    expect(call.args).toEqual([
      "compose",
      "--project-name",
      "agribid-e2e",
      "-f",
      "compose.yaml",
      "down",
      "--volumes",
    ]);
  });

  it("drops the variables that pick a project or a Docker daemon", () => {
    expect(call.env).toEqual({ PATH: "/bin" });
  });
});

describe("composeCall projects", () => {
  it("takes the load test's project and no other", () => {
    const call = composeCall({}, "compose.yaml", ["up"], "agribid-load");
    expect(call.args[2]).toBe("agribid-load");
    expect(() =>
      composeCall({}, "compose.yaml", ["down"], "agribid-local")
    ).toThrow("not a throwaway project");
  });
});
