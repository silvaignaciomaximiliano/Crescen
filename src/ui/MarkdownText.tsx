import React from 'react';
import { Text, View, StyleProp, TextStyle } from 'react-native';

/**
 * Minimal markdown renderer for Coach replies. Zero dependencies — uses only RN
 * primitives so it behaves identically on web, iOS and Android.
 *
 * SUPPORTED (rendered):
 *   - **bold**            → bold nested <Text>
 *   - lines starting with "- ", "* " or "• "  → bullet list item
 *   - line breaks (\n)    → one <Text> per line
 *
 * UNSUPPORTED (degraded to legible text — never leaves stray symbols, never
 * breaks the render):
 *   - ## headings         → the leading # and spaces are stripped; text shown plain
 *   - *italic* / _italic_ → emphasis markers removed, text shown plain
 *   - `code`              → backticks removed, text shown plain
 *   - [text](url)         → shown as "text" (url and brackets dropped)
 *
 * The base style (fontSize, lineHeight, color, maxFontSizeMultiplier) is inherited
 * from the `style`/`maxFontSizeMultiplier` props applied to every line, so it
 * matches the surrounding bubble without hardcoding anything.
 */

interface Props {
  text: string;
  style?: StyleProp<TextStyle>;
  maxFontSizeMultiplier?: number;
}

/** Strip unsupported inline markdown down to legible text. Order matters.
 *  Exported for unit testing. */
export function degradeInline(s: string): string {
  return s
    // links [text](url) → text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    // inline code `code` → code
    .replace(/`([^`]+)`/g, '$1')
    // italic *text* or _text_ → text  (single markers; ** is handled before this)
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1$2')
    .replace(/(^|[^_])_([^_\n]+)_(?!_)/g, '$1$2');
}

/** Split a line into normal/bold segments on **...**. Returns nested <Text>. */
function renderInline(line: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Split on **bold**, keeping the captured groups
  const parts = line.split(/\*\*([^*]+)\*\*/g);
  parts.forEach((part, i) => {
    if (part === '') return;
    // Odd indices are the bold captures
    if (i % 2 === 1) {
      nodes.push(
        <Text key={`${keyPrefix}-b${i}`} style={{ fontWeight: '700' }}>{degradeInline(part)}</Text>
      );
    } else {
      nodes.push(degradeInline(part));
    }
  });
  return nodes;
}

export function MarkdownText({ text, style, maxFontSizeMultiplier }: Props) {
  // Normalize and split into lines. Collapse 3+ blank lines to keep spacing sane.
  const lines = (text ?? '').replace(/\r\n/g, '\n').split('\n');

  return (
    <View>
      {lines.map((raw, idx) => {
        // Heading: strip leading #'s and spaces → plain line
        let line = raw.replace(/^\s{0,3}#{1,6}\s+/, '');

        // List item: "- ", "* " or "• " at start
        const listMatch = line.match(/^\s*[-*•]\s+(.*)$/);
        if (listMatch) {
          return (
            <View key={idx} style={{ flexDirection: 'row' }}>
              <Text style={style} maxFontSizeMultiplier={maxFontSizeMultiplier}>{'•  '}</Text>
              <Text style={[style, { flex: 1 }]} maxFontSizeMultiplier={maxFontSizeMultiplier}>
                {renderInline(listMatch[1], `l${idx}`)}
              </Text>
            </View>
          );
        }

        // Blank line → small spacer (preserves paragraph separation)
        if (line.trim() === '') {
          return <Text key={idx} style={style} maxFontSizeMultiplier={maxFontSizeMultiplier}>{''}</Text>;
        }

        return (
          <Text key={idx} style={style} maxFontSizeMultiplier={maxFontSizeMultiplier}>
            {renderInline(line, `p${idx}`)}
          </Text>
        );
      })}
    </View>
  );
}
