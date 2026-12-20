import { Fragment, type ReactNode } from "react";
import { Platform, Text, View } from "react-native";

import { parse, pieces } from "@/lib/markdown";
import { spacing, text, useColors } from "@/lib/theme";

/**
 * The assistant's answer, as the Markdown it writes: paragraphs, headings, lists, code and
 * tables, with **bold** and `code` inside a line. Only what a model writes, read with a few
 * rules, so the app needs no Markdown package. A table becomes one line a row, its cells
 * joined, since a phone has no room for columns.
 */
export function Reply({ children }: { children: string }) {
  const colors = useColors();
  const blocks = parse(children);
  const mono = Platform.OS === "ios" ? "Menlo" : "monospace";

  return (
    <View style={{ gap: spacing.sm }}>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "heading":
            return (
              <Text key={index} style={{ color: colors.text, fontSize: text.body, fontWeight: "700", lineHeight: 22 }}>
                {inline(block.text, colors.surface, mono)}
              </Text>
            );
          case "code":
            return (
              <Text key={index} selectable style={{ color: colors.text, fontFamily: mono, fontSize: text.small, lineHeight: 18, backgroundColor: colors.surface, padding: spacing.sm, borderRadius: 6 }}>
                {block.text}
              </Text>
            );
          case "list":
            return (
              <View key={index} style={{ gap: 2 }}>
                {block.items.map((item, at) => (
                  <View key={at} style={{ flexDirection: "row", gap: spacing.sm }}>
                    <Text style={{ color: colors.muted, fontSize: text.body, lineHeight: 22, minWidth: block.ordered ? 20 : 10 }}>{block.ordered ? `${at + 1}.` : "•"}</Text>
                    <Text selectable style={{ flex: 1, color: colors.text, fontSize: text.body, lineHeight: 22 }}>
                      {inline(item, colors.surface, mono)}
                    </Text>
                  </View>
                ))}
              </View>
            );
          case "table":
            return (
              <View key={index} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8, overflow: "hidden" }}>
                {block.rows.map((row, at) => (
                  <Text
                    key={at}
                    selectable
                    style={{
                      color: at === 0 ? colors.muted : colors.text,
                      fontSize: text.small,
                      fontWeight: at === 0 ? "600" : "400",
                      lineHeight: 18,
                      paddingHorizontal: spacing.sm,
                      paddingVertical: 6,
                      borderTopWidth: at === 0 ? 0 : 1,
                      borderTopColor: colors.border,
                    }}>
                    {row.map((cell, i) => (
                      <Fragment key={i}>
                        {i > 0 ? <Text style={{ color: colors.muted }}>{"  ·  "}</Text> : null}
                        {inline(cell, colors.surface, mono)}
                      </Fragment>
                    ))}
                  </Text>
                ))}
              </View>
            );
          default:
            return (
              <Text key={index} selectable style={{ color: colors.text, fontSize: text.body, lineHeight: 22 }}>
                {inline(block.text, colors.surface, mono)}
              </Text>
            );
        }
      })}
    </View>
  );
}

/** A line's pieces, with **bold** and `code` styled. */
function inline(source: string, codeBackground: string, mono: string): ReactNode[] {
  return pieces(source).map((piece, index) =>
    piece.kind === "bold" ? (
      <Text key={index} style={{ fontWeight: "700" }}>
        {piece.text}
      </Text>
    ) : piece.kind === "code" ? (
      <Text key={index} style={{ fontFamily: mono, backgroundColor: codeBackground }}>
        {piece.text}
      </Text>
    ) : (
      piece.text
    ),
  );
}
