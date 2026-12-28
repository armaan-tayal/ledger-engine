import { readFileSync } from "node:fs";
export default ({ mode }) => ({
  define: {
    __READ_ONLY__: mode === "portfolio",
    __SHOWCASE__:
      mode === "portfolio"
        ? readFileSync(
            new URL("../demo-data/snapshot.json", import.meta.url),
            "utf8",
          )
        : "null",
  },
});
