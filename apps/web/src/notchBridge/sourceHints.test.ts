import { describe, expect, it } from "vite-plus/test";

import { addSourceHints } from "../../vite/sourceHints";

describe("addSourceHints", () => {
  it("writes the place and component of plain elements, and keeps every line", () => {
    const code = `// é 👋\nexport function Row() {\n  return (\n    <li className="a">\n      <b>x</b>\n    </li>\n  );\n}\n`;
    const out = addSourceHints(code, "components/Row.tsx")!;
    expect(out).toContain('<li data-t3src="components/Row.tsx|4:5|Row|" className="a">');
    expect(out).toContain('<b data-t3src="components/Row.tsx|5:7|Row|">x</b>');
    expect(out.split("\n")).toHaveLength(code.split("\n").length);
  });

  it("marks only components that pass their props on", () => {
    const out = addSourceHints(
      `import { Button } from "../ui/button";\nimport { Menu } from "@base-ui/react/menu";\nimport { Card } from "./Card";\nconst Bar = memo(() => <Card><Button<"a"> {...p} /><Menu.Item /></Card>);\n`,
      "a.tsx",
    )!;
    expect(out).toContain("<Card>");
    expect(out).toContain('<Button<"a"> data-t3src="a.tsx|4:30|Bar|Button" {...p} />');
    expect(out).toContain('<Menu.Item data-t3src="a.tsx|4:52|Bar|Menu.Item" />');
  });

  it("leaves fragments, and files without elements, alone", () => {
    expect(addSourceHints("const A = () => <>x</>;", "a.tsx")).toBeNull();
    expect(addSourceHints("const a = 1 < 2;", "a.tsx")).toBeNull();
  });
});
