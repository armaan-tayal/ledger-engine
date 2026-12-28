import { readFileSync } from "node:fs";
export default ({ mode }) => ({
  plugins:
    mode === "recruiter"
      ? [
          {
            name: "recruiter-endpoint",
            transformIndexHtml() {
              return [
                {
                  tag: "meta",
                  attrs: { name: "demo-api", content: "__PORT_5055__" },
                  injectTo: "head",
                },
              ];
            },
          },
        ]
      : [],
  define: {
    __RECRUITER__: mode === "recruiter" || mode === "hosted",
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
