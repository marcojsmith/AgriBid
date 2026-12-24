import { describe, expect, it, vi } from "vitest";
import { createRoutesFromChildren, Route } from "react-router-dom";

import { lazyPage, preloadRoute } from "./lazyPage";

const page = () => Promise.resolve({ default: () => null });

describe("preloadRoute", () => {
  const mine = vi.fn(page);
  const admin = vi.fn(page);
  const other = vi.fn(page);
  const Mine = lazyPage(mine);
  const Admin = lazyPage(admin);
  const Other = lazyPage(other);
  const routes = createRoutesFromChildren(
    <>
      <Route
        path="/mine/:id"
        element={
          <div>
            <Mine />
          </div>
        }
      />
      <Route element={<div />}>
        <Route path="/admin" element={<Admin />} />
      </Route>
      <Route path="/other" element={<Other />} />
    </>
  );

  it("loads only the matched page, however deep it is wrapped", () => {
    preloadRoute(routes, "/mine/1");
    expect(mine).toHaveBeenCalledOnce();
    expect(admin).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
  });

  it("finds a page under a layout route", () => {
    preloadRoute(routes, "/admin");
    expect(admin).toHaveBeenCalledOnce();
  });

  it("does nothing for an unknown address", () => {
    preloadRoute(routes, "/nowhere");
    expect(other).not.toHaveBeenCalled();
  });

  it("leaves a failed load to the page's own render", async () => {
    const failing = vi.fn(() => Promise.reject(new Error("offline")));
    const Failing = lazyPage(failing);
    preloadRoute(
      createRoutesFromChildren(<Route path="/" element={<Failing />} />),
      "/"
    );
    await Promise.resolve();
    expect(failing).toHaveBeenCalledOnce();
  });
});
