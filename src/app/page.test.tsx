import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import Home from "./page";

describe("public landing page", () => {
  it("highlights the deal capacity editor and links to the platform demo and repo", () => {
    const html = renderToStaticMarkup(<Home />);

    expect(html).toContain("From phone");
    expect(html).toContain("The Staff checkout");
    expect(html).toContain("Open Deal Capacity Editor");
    expect(html).toContain("promotion-linked sales");
    expect(html).toContain("Try Live Demo");
    expect(html).toContain("fictional customer and transaction data");
    expect(html).toContain('href="/deals"');
    expect(html).toContain('href="/login"');
    expect(html).toContain('href="/demo"');
    expect(html).toContain("https://github.com/srinathdoggala-tech/neotaste-deal-capacity-editor");
    expect(html).toContain('href="#home-title"');
  });
});
