'use client';

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import LinkExtension from '@tiptap/extension-link';
import { ResizableImage } from './ResizableImageExtension';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import { Table, TableRow, TableCell, TableHeader, TableView, createColGroup } from '@tiptap/extension-table';
import {
  CellSelection,
  TableMap,
  selectedRect,
  cellAround,
  isInTable,
  columnResizing,
  columnResizingPluginKey,
  tableEditing,
} from '@tiptap/pm/tables';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { SelectionBookmark } from '@tiptap/pm/state';
import type { Node as PMNode, DOMOutputSpec } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { Node, Extension, Mark, mergeAttributes } from '@tiptap/core';

import {
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  List,
  ListOrdered,
  Indent,
  Outdent,
  Quote,
  Code,
  Link as LinkIcon,
  Image as ImageIcon,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Minus,
  Undo,
  Redo,
  Upload,
  Lightbulb,
  Sparkles,
  ChevronDown,
  Table as TableIcon,
  Plus,
  Trash2,
  ArrowUpDown,
  ArrowLeftRight,
  Grid3X3,
  Sliders,
  Type,
  Check,
  WrapText,
  PaintBucket,
  SquareDashed,
  Rows3,
  Columns3,
  PaintRoller,
  Grid2x2,
} from 'lucide-react';

// Custom TipTap Callout Node for editorial Tip, Warning, and Key Insight cards
const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      type: {
        default: 'tip',
        parseHTML: (element) => {
          if (element.classList.contains('callout-warning')) return 'warning';
          if (element.classList.contains('callout-key')) return 'key';
          return 'tip';
        },
        renderHTML: (attributes) => {
          return {
            class: `callout callout-${attributes.type || 'tip'}`,
          };
        },
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div.callout',
      },
      {
        tag: 'div[class*="callout"]',
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes), 0];
  },
});

// Custom Indent Extension for paragraphs, headings, blockquotes, and lists
const IndentExtension = Extension.create({
  name: 'indent',

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading', 'blockquote'],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (element) => {
              const dataIndent = element.getAttribute('data-indent');
              if (dataIndent) return parseInt(dataIndent, 10);
              const match = element.style.marginLeft.match(/([\d.]+)rem/);
              return match ? Math.min(Math.round(parseFloat(match[1]) / 1.5), 6) : 0;
            },
            renderHTML: (attributes) => {
              if (!attributes.indent || attributes.indent <= 0) {
                return {};
              }
              return {
                'data-indent': attributes.indent,
                style: `margin-left: ${attributes.indent * 1.5}rem;`,
              };
            },
          },
        },
      },
    ];
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        // 1. If in a list item and can sink to a sub-list (2nd+ item):
        if (this.editor.can().sinkListItem('listItem')) {
          return this.editor.chain().focus().sinkListItem('listItem').run();
        }
        // 2. If in a list on 1st item (can't sink directly, split and nest):
        if (this.editor.isActive('bulletList') || this.editor.isActive('orderedList')) {
          return this.editor.chain().focus().splitListItem('listItem').sinkListItem('listItem').run();
        }
        // 3. Otherwise indent block (paragraph, heading, blockquote):
        const currentIndent =
          this.editor.getAttributes('paragraph').indent ||
          this.editor.getAttributes('heading').indent ||
          this.editor.getAttributes('blockquote').indent ||
          0;
        if (currentIndent < 6) {
          return this.editor
            .chain()
            .focus()
            .updateAttributes('paragraph', { indent: currentIndent + 1 })
            .updateAttributes('heading', { indent: currentIndent + 1 })
            .updateAttributes('blockquote', { indent: currentIndent + 1 })
            .run();
        }
        return false;
      },
      'Shift-Tab': () => {
        // 1. If in a nested list item, lift to parent list:
        if (this.editor.can().liftListItem('listItem')) {
          return this.editor.chain().focus().liftListItem('listItem').run();
        }
        // 2. If in top-level list, lift out to normal paragraph:
        if (this.editor.isActive('orderedList')) {
          return this.editor.chain().focus().toggleOrderedList().run();
        }
        if (this.editor.isActive('bulletList')) {
          return this.editor.chain().focus().toggleBulletList().run();
        }
        // 3. Otherwise decrease block indent:
        const currentIndent =
          this.editor.getAttributes('paragraph').indent ||
          this.editor.getAttributes('heading').indent ||
          this.editor.getAttributes('blockquote').indent ||
          0;
        if (currentIndent > 0) {
          return this.editor
            .chain()
            .focus()
            .updateAttributes('paragraph', { indent: currentIndent - 1 })
            .updateAttributes('heading', { indent: currentIndent - 1 })
            .updateAttributes('blockquote', { indent: currentIndent - 1 })
            .run();
        }
        return false;
      },
    };
  },
});

const SPACING_NODE_TYPES = ['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'listItem'];

export const LINE_HEIGHT_OPTIONS = [
  { label: '1.15', tag: 'Very Tight', value: '1.15' },
  { label: '1.25', tag: 'Tight', value: '1.25' },
  { label: '1.4', tag: 'Compact', value: '1.4' },
  { label: '1.55', tag: 'Snug', value: '1.55' },
  { label: '1.7', tag: 'Relaxed', value: '1.7' },
  { label: '1.85', tag: 'Default', value: 'default' },
];

export const PARAGRAPH_SPACING_OPTIONS = [
  { label: '0px', tag: 'None', value: '0' },
  { label: '4px', tag: 'Minimal', value: '0.25' },
  { label: '8px', tag: 'Compact', value: '0.5' },
  { label: '12px', tag: 'Snug', value: '0.75' },
  { label: '16px', tag: 'Medium', value: '1' },
  { label: '24px', tag: 'Default', value: 'default' },
];

export const SPACING_PRESETS = [
  { label: 'Tight', desc: '1.25 line · 4px gap', lh: '1.25', ps: '0.25' },
  { label: 'Compact', desc: '1.4 line · 8px gap', lh: '1.4', ps: '0.5' },
  { label: 'Balanced', desc: '1.55 line · 12px gap', lh: '1.55', ps: '0.75' },
  { label: 'Default', desc: '1.85 line · 24px gap', lh: 'default', ps: 'default' },
];

// Custom TipTap Extension for Per-Block & Document Line Spacing and Paragraph Spacing
const SpacingExtension = Extension.create({
  name: 'spacing',

  addGlobalAttributes() {
    return [
      {
        types: SPACING_NODE_TYPES,
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (element) => {
              const attr = element.getAttribute('data-lh');
              if (attr) return attr;
              const lh = element.style?.lineHeight;
              return lh && ['1.15', '1.25', '1.4', '1.55', '1.7', '1.85'].includes(lh) ? lh : null;
            },
            renderHTML: (attributes) => {
              if (!attributes.lineHeight) return {};
              return {
                'data-lh': attributes.lineHeight,
                style: `line-height: ${attributes.lineHeight};`,
              };
            },
          },
          paragraphSpacing: {
            default: null,
            parseHTML: (element) => {
              const attr = element.getAttribute('data-ps');
              if (attr !== null && attr !== '') return attr;
              const mb = element.style?.marginBottom;
              if (!mb) return null;
              const map: Record<string, string> = {
                '0': '0',
                '0px': '0',
                '0.25rem': '0.25',
                '0.5rem': '0.5',
                '0.75rem': '0.75',
                '1rem': '1',
                '1.5rem': '1.5',
              };
              return map[mb] ?? null;
            },
            renderHTML: (attributes) => {
              if (attributes.paragraphSpacing === null || attributes.paragraphSpacing === undefined) {
                return {};
              }
              const remVal = attributes.paragraphSpacing === '0' ? '0' : `${attributes.paragraphSpacing}rem`;
              return {
                'data-ps': attributes.paragraphSpacing,
                style: `margin-bottom: ${remVal};`,
              };
            },
          },
        },
      },
    ];
  },
});

// Seed baseline column widths from rendered DOM when user drags any column divider
function seedMissingColWidthsAtCell(view: EditorView, cellPos: number) {
  try {
    const $cell = view.state.doc.resolve(cellPos);
    const tableNode = $cell.node(-1);
    const tableStart = $cell.start(-1);
    if (!tableNode || tableNode.type.name !== 'table') return;

    const map = TableMap.get(tableNode);
    let anyMissing = false;
    for (let c = 0; c < map.width; c++) {
      const firstCellOffset = map.map[c];
      const cell = tableNode.nodeAt(firstCellOffset);
      if (!cell?.attrs?.colwidth) {
        anyMissing = true;
        break;
      }
    }
    if (!anyMissing) return;

    const tableDom = view.nodeDOM(tableStart - 1) as HTMLElement | null;
    const actualTable = tableDom?.tagName === 'TABLE' ? tableDom : tableDom?.querySelector('table');
    const colEls = actualTable?.querySelectorAll('colgroup > col');
    const firstRowCells = actualTable?.querySelectorAll('tbody > tr:first-child > th, tbody > tr:first-child > td');

    const measuredColWidths: number[] = [];
    for (let c = 0; c < map.width; c++) {
      const colW = colEls?.[c] ? Math.round((colEls[c] as HTMLElement).getBoundingClientRect().width) : 0;
      const cellW = firstRowCells?.[c] ? Math.round((firstRowCells[c] as HTMLElement).getBoundingClientRect().width) : 0;
      measuredColWidths.push(Math.max(45, colW || cellW || 140));
    }

    let tr = view.state.tr;
    const seen = new Set<number>();
    for (let r = 0; r < map.height; r++) {
      for (let c = 0; c < map.width; c++) {
        const cellOffset = map.map[r * map.width + c];
        if (seen.has(cellOffset)) continue;
        seen.add(cellOffset);
        const cellNode = tableNode.nodeAt(cellOffset);
        if (!cellNode) continue;
        const colspan = cellNode.attrs.colspan || 1;
        const existing = cellNode.attrs.colwidth as number[] | null;
        const nextColwidth: number[] = [];
        let changed = false;
        for (let j = 0; j < colspan; j++) {
          const cur = existing && existing[j] ? existing[j] : 0;
          if (cur > 0) {
            nextColwidth.push(cur);
          } else {
            nextColwidth.push(measuredColWidths[c + j] || 140);
            changed = true;
          }
        }
        if (changed) {
          tr = tr.setNodeMarkup(tableStart + cellOffset, undefined, {
            ...cellNode.attrs,
            colwidth: nextColwidth,
          });
        }
      }
    }
    if (tr.docChanged) {
      view.dispatch(tr);
    }
  } catch {}
}

// Custom TableView that keeps data-borders, table-layout: fixed, and colgroup widths live in the editor
class EditorialTableView extends TableView {
  constructor(node: PMNode, cellMinWidth: number, view: EditorView) {
    super(node, cellMinWidth, view);
    this.table.classList.add('editorial-table');
    this.syncTableAttributes(node);
  }

  syncTableAttributes(node: PMNode) {
    const borderStyle = String(node.attrs.borderStyle || 'all');
    this.table.setAttribute('data-borders', borderStyle);

    const row = node.firstChild;
    let hasAnyColWidth = false;
    let allColsHaveWidth = true;
    let totalColWidth = 0;

    if (row) {
      for (let i = 0; i < row.childCount; i++) {
        const cell = row.child(i);
        const colspan = cell.attrs.colspan || 1;
        const colwidth = cell.attrs.colwidth as number[] | null | undefined;
        for (let j = 0; j < colspan; j++) {
          const w = colwidth && colwidth[j] ? Number(colwidth[j]) : 0;
          if (w > 0) {
            hasAnyColWidth = true;
            totalColWidth += w;
          } else {
            allColsHaveWidth = false;
            totalColWidth += Math.max(this.cellMinWidth || 45, 100);
          }
        }
      }
    } else {
      allColsHaveWidth = false;
    }

    if (allColsHaveWidth && hasAnyColWidth) {
      this.table.style.tableLayout = 'fixed';
      this.table.style.width = `${totalColWidth}px`;
      this.table.style.minWidth = `${totalColWidth}px`;
    } else if (hasAnyColWidth) {
      this.table.style.tableLayout = 'fixed';
      this.table.style.width = '100%';
      this.table.style.minWidth = `${totalColWidth}px`;
    } else {
      this.table.style.tableLayout = '';
      this.table.style.width = '100%';
      this.table.style.minWidth = '';
    }
  }

  update(node: PMNode) {
    const ok = super.update(node);
    if (!ok) return false;
    this.syncTableAttributes(node);
    return true;
  }
}

interface CustomTableOptions {
  HTMLAttributes: Record<string, unknown>;
  resizable: boolean;
  renderWrapper: boolean;
  handleWidth: number;
  cellMinWidth: number;
  View: typeof TableView | null;
  lastColumnResizable: boolean;
  allowTableNodeSelection: boolean;
  shouldDragSelectCells?: () => boolean;
}

// Custom Table allowing explicit table layout styles, border modes, smooth mouse text selection, & live column resize
const CustomTable = Table.extend<CustomTableOptions>({
  addOptions() {
    return {
      ...this.parent?.(),
      shouldDragSelectCells: () => false,
    } as CustomTableOptions;
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      style: {
        default: null,
        parseHTML: (element) => element.getAttribute('style'),
        renderHTML: (attributes) => {
          if (!attributes.style) return {};
          return { style: attributes.style };
        },
      },
      borderStyle: {
        default: 'all',
        parseHTML: (element) => element.getAttribute('data-borders') || 'all',
        renderHTML: (attributes) => {
          if (!attributes.borderStyle || attributes.borderStyle === 'all') {
            return { 'data-borders': 'all' };
          }
          return { 'data-borders': attributes.borderStyle };
        },
      },
    };
  },

  renderHTML({ node, HTMLAttributes }) {
    const { colgroup, tableWidth, tableMinWidth } = createColGroup(node, this.options.cellMinWidth);
    const userStyle = typeof HTMLAttributes.style === 'string' ? HTMLAttributes.style : '';
    const computedStyle = userStyle
      ? userStyle
      : tableWidth
        ? `table-layout: fixed; width: ${tableWidth}`
        : tableMinWidth
          ? `min-width: ${tableMinWidth}`
          : '';

    const table: DOMOutputSpec = [
      'table',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, computedStyle ? { style: computedStyle } : {}),
      colgroup,
      ['tbody', 0],
    ];
    return (this.options.renderWrapper ? ['div', { class: 'tableWrapper' }, table] : table) as DOMOutputSpec;
  },

  addProseMirrorPlugins() {
    const resizePlugins =
      this.options.resizable && this.editor.isEditable
        ? [
            columnResizing({
              handleWidth: this.options.handleWidth,
              cellMinWidth: this.options.cellMinWidth,
              defaultCellMinWidth: 120,
              View: this.options.View ?? undefined,
              lastColumnResizable: this.options.lastColumnResizable,
            }),
          ]
        : [];

    // Seed sibling column widths cleanly just before prosemirror-tables starts dragging a column divider
    const seedColWidthsPlugin = new Plugin({
      key: new PluginKey('seedColWidthsBeforeResize'),
      props: {
        handleDOMEvents: {
          mousedown: (view) => {
            const resizeState = columnResizingPluginKey.getState(view.state);
            if (resizeState && resizeState.activeHandle > -1 && !resizeState.dragging) {
              seedMissingColWidthsAtCell(view, resizeState.activeHandle);
            }
            return false;
          },
        },
      },
    });

    // Only intercept mouse drag for multi-cell orange selection when Shift, Alt, or Multi-Select is active.
    // Otherwise let normal left-click & drag select text smoothly without needing Ctrl!
    const baseEditingPlugin = tableEditing({
      allowTableNodeSelection: this.options.allowTableNodeSelection,
    });
    const origEditingMouseDown = baseEditingPlugin.spec.props?.handleDOMEvents?.mousedown;
    const shouldDragSelectCells = this.options.shouldDragSelectCells;

    const textFriendlyEditingPlugin = new Plugin({
      ...baseEditingPlugin.spec,
      props: {
        ...baseEditingPlugin.spec.props,
        handleDOMEvents: {
          ...baseEditingPlugin.spec.props?.handleDOMEvents,
          mousedown: (view, event) => {
            if (event.shiftKey || event.altKey || shouldDragSelectCells?.()) {
              return origEditingMouseDown ? origEditingMouseDown.call(baseEditingPlugin, view, event) : false;
            }
            return false;
          },
        },
      },
    });

    return [seedColWidthsPlugin, ...resizePlugins, textFriendlyEditingPlugin];
  },
});

// Custom TableRow, TableCell, and TableHeader allowing custom inline styles (height, padding, width)
const CustomTableRow = TableRow.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      style: {
        default: null,
        parseHTML: (element) => element.getAttribute('style'),
        renderHTML: (attributes) => {
          if (!attributes.style) return {};
          return { style: attributes.style };
        },
      },
    };
  },
});

const CustomTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      style: {
        default: null,
        parseHTML: (element) => element.getAttribute('style'),
        renderHTML: (attributes) => {
          if (!attributes.style) return {};
          return { style: attributes.style };
        },
      },
    };
  },
});

const CustomTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      style: {
        default: null,
        parseHTML: (element) => element.getAttribute('style'),
        renderHTML: (attributes) => {
          if (!attributes.style) return {};
          return { style: attributes.style };
        },
      },
    };
  },
});

// Custom TipTap Mark for Font Family
const FontFamilyExtension = Mark.create({
  name: 'fontFamily',

  addAttributes() {
    return {
      fontFamily: {
        default: null,
        parseHTML: (element) => element.style?.fontFamily?.replace(/['"]+/g, '') || null,
        renderHTML: (attributes) => {
          if (!attributes.fontFamily) {
            return {};
          }
          return {
            style: `font-family: ${attributes.fontFamily};`,
          };
        },
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[style*="font-family"]',
        getAttrs: (element) => {
          const fontFamily = (element as HTMLElement).style?.fontFamily;
          if (!fontFamily) return false;
          return { fontFamily };
        },
      },
      {
        style: 'font-family',
        getAttrs: (value) => {
          if (!value) return false;
          return { fontFamily: value };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0];
  },
});

// Custom TipTap Mark for Font Size
const FontSizeExtension = Mark.create({
  name: 'fontSize',

  addAttributes() {
    return {
      fontSize: {
        default: null,
        parseHTML: (element) => element.style?.fontSize || null,
        renderHTML: (attributes) => {
          if (!attributes.fontSize) {
            return {};
          }
          return {
            style: `font-size: ${attributes.fontSize};`,
          };
        },
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[style*="font-size"]',
        getAttrs: (element) => {
          const fontSize = (element as HTMLElement).style?.fontSize;
          if (!fontSize) return false;
          return { fontSize };
        },
      },
      {
        style: 'font-size',
        getAttrs: (value) => {
          if (!value) return false;
          return { fontSize: value };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0];
  },
});

export const BLOG_FONT_FAMILIES = [
  {
    name: 'Default (System Sans)',
    shortName: 'Default',
    value: 'default',
    fontFamily: 'inherit',
    category: 'System',
    description: 'Site default clean editorial typography',
  },
  {
    name: 'Inter',
    shortName: 'Inter',
    value: 'Inter, system-ui, -apple-system, sans-serif',
    fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
    category: 'Modern Sans',
    description: 'Substack & Medium style ultra-clean reading',
  },
  {
    name: 'Merriweather',
    shortName: 'Merriweather',
    value: 'Merriweather, Georgia, serif',
    fontFamily: 'Merriweather, Georgia, serif',
    category: 'Editorial Serif',
    description: 'Screen-crafted #1 longform reading serif',
  },
  {
    name: 'Playfair Display',
    shortName: 'Playfair',
    value: '"Playfair Display", Georgia, serif',
    fontFamily: '"Playfair Display", Georgia, serif',
    category: 'Luxury Serif',
    description: 'High-contrast headline & pull-quote elegance',
  },
  {
    name: 'Lora',
    shortName: 'Lora',
    value: 'Lora, Georgia, serif',
    fontFamily: 'Lora, Georgia, serif',
    category: 'Literary Serif',
    description: 'Contemporary essay & storytelling serif',
  },
  {
    name: 'DM Serif Display',
    shortName: 'DM Serif',
    value: '"DM Serif Display", Georgia, serif',
    fontFamily: '"DM Serif Display", Georgia, serif',
    category: 'Display Serif',
    description: 'Bold distinctive publication styling',
  },
  {
    name: 'Roboto',
    shortName: 'Roboto',
    value: 'Roboto, Arial, sans-serif',
    fontFamily: 'Roboto, Arial, sans-serif',
    category: 'Clean Sans',
    description: 'Crisp, modern tech & analytical sans',
  },
  {
    name: 'Georgia',
    shortName: 'Georgia',
    value: 'Georgia, Cambria, serif',
    fontFamily: 'Georgia, Cambria, serif',
    category: 'Classic Serif',
    description: 'Universally supported timeless book serif',
  },
  {
    name: 'Fira Code',
    shortName: 'Fira Code',
    value: '"Fira Code", monospace',
    fontFamily: '"Fira Code", monospace',
    category: 'Monospace',
    description: 'Formulas, financial data & code snippets',
  },
];

export const BLOG_FONT_SIZES = [
  { label: 'Default', value: 'default', px: 16, tag: 'Default' },
  { label: '12px', value: '12px', px: 12, tag: 'Footnote' },
  { label: '14px', value: '14px', px: 14, tag: 'Caption' },
  { label: '16px', value: '16px', px: 16, tag: 'Standard' },
  { label: '18px', value: '18px', px: 18, tag: 'Lead Body' },
  { label: '20px', value: '20px', px: 20, tag: 'Subhead' },
  { label: '24px', value: '24px', px: 24, tag: 'Heading 3' },
  { label: '28px', value: '28px', px: 28, tag: 'Heading 2' },
  { label: '32px', value: '32px', px: 32, tag: 'Heading 1' },
  { label: '36px', value: '36px', px: 36, tag: 'Hero Title' },
];

interface ToolbarPopoverProps {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  widthPx?: number;
  maxHeightPx?: number;
  className?: string;
  children: React.ReactNode;
}

/**
 * Portals toolbar dropdowns into `document.body` so `backdrop-blur`, `overflow-x-auto`,
 * and `overflow-hidden` on mobile/tablet editor bars never clip or trap `position: fixed`.
 */
function ToolbarPopover({
  open,
  anchorRef,
  onClose,
  widthPx = 300,
  maxHeightPx = 360,
  className = '',
  children,
}: ToolbarPopoverProps) {
  const [coords, setCoords] = useState<{
    isMobile: boolean;
    top?: number;
    bottom?: number;
    left?: number;
    width?: number;
    maxHeight: number;
  } | null>(null);

  useEffect(() => {
    if (!open || typeof window === 'undefined') {
      setCoords(null);
      return;
    }

    const compute = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw < 640 || !anchorRef.current) {
        setCoords({
          isMobile: true,
          maxHeight: Math.round(vh * 0.65),
        });
        return;
      }

      const rect = anchorRef.current.getBoundingClientRect();
      const targetW = Math.min(widthPx, vw - 24);
      const clampedLeft = Math.max(12, Math.min(rect.left, vw - targetW - 12));
      const spaceBelow = vh - rect.bottom - 14;
      const spaceAbove = rect.top - 14;

      if (spaceBelow >= 220 || spaceBelow >= spaceAbove) {
        setCoords({
          isMobile: false,
          top: Math.round(rect.bottom + 6),
          left: Math.round(clampedLeft),
          width: Math.round(targetW),
          maxHeight: Math.min(maxHeightPx, Math.max(180, Math.round(spaceBelow))),
        });
      } else {
        setCoords({
          isMobile: false,
          bottom: Math.round(vh - rect.top + 6),
          left: Math.round(clampedLeft),
          width: Math.round(targetW),
          maxHeight: Math.min(maxHeightPx, Math.max(180, Math.round(spaceAbove))),
        });
      }
    };

    compute();
    window.addEventListener('resize', compute);
    window.addEventListener('scroll', compute, true);
    return () => {
      window.removeEventListener('resize', compute);
      window.removeEventListener('scroll', compute, true);
    };
  }, [open, anchorRef, widthPx, maxHeightPx]);

  if (!open || !coords || typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[9998] bg-slate-950/40 sm:bg-transparent touch-manipulation"
        onClick={onClose}
      />
      <div
        style={
          coords.isMobile
            ? { maxHeight: `${coords.maxHeight}px` }
            : {
                top: coords.top !== undefined ? `${coords.top}px` : undefined,
                bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
                left: `${coords.left}px`,
                width: `${coords.width}px`,
                maxHeight: `${coords.maxHeight}px`,
              }
        }
        className={`fixed z-[9999] overflow-y-auto bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 shadow-2xl text-xs animate-in fade-in-50 ${
          coords.isMobile ? 'inset-x-3 bottom-3 rounded-2xl' : 'rounded-xl'
        } ${className}`}
      >
        {children}
      </div>
    </>,
    document.body
  );
}

interface TipTapEditorProps {
  content: string;
  onChange: (html: string) => void;
}

export function TipTapEditor({ content, onChange }: TipTapEditorProps) {
  const [imageUrl, setImageUrl] = useState('');
  const [showImageModal, setShowImageModal] = useState(false);
  const [showCardsMenu, setShowCardsMenu] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Table Controls State
  const [showTableModal, setShowTableModal] = useState(false);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [tableHeader, setTableHeader] = useState(true);
  const [showRowHeightMenu, setShowRowHeightMenu] = useState(false);
  const [showColWidthMenu, setShowColWidthMenu] = useState(false);
  const [showCellBgMenu, setShowCellBgMenu] = useState(false);
  const [showBordersMenu, setShowBordersMenu] = useState(false);
  const [customRowHeightInput, setCustomRowHeightInput] = useState('44');
  const [customColWidthInput, setCustomColWidthInput] = useState('180');
  const [applyRowToAll, setApplyRowToAll] = useState(false);
  const [resizeBadge, setResizeBadge] = useState<{ label: string; x: number; y: number } | null>(null);
  const [multiSelectTableMode, setMultiSelectTableMode] = useState(false);
  const multiSelectTableModeRef = React.useRef(false);
  const multiSelectAnchorPosRef = React.useRef<number | null>(null);

  // Format Painter State
  interface CopiedFormatSpec {
    fontFamily: string | null;
    fontSize: string | null;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
    textAlign: string | null;
    lineHeight: string | null;
    paragraphSpacing: string | null;
    cellBackground: string | null;
  }
  const [copiedFormat, setCopiedFormat] = useState<CopiedFormatSpec | null>(null);
  const copiedFormatRef = React.useRef<CopiedFormatSpec | null>(null);

  // Typography Controls State
  const [showFontMenu, setShowFontMenu] = useState(false);
  const [showFontSizeMenu, setShowFontSizeMenu] = useState(false);
  const [showSpacingMenu, setShowSpacingMenu] = useState(false);
  const [spacingScope, setSpacingScope] = useState<'selection' | 'all'>('selection');
  const savedSelectionBookmarkRef = useRef<SelectionBookmark | null>(null);

  // Anchor refs for portaled mobile/tablet/desktop dropdowns
  const fontBtnRef = useRef<HTMLButtonElement | null>(null);
  const fontSizeBtnRef = useRef<HTMLButtonElement | null>(null);
  const spacingBtnRef = useRef<HTMLButtonElement | null>(null);
  const cardsBtnRef = useRef<HTMLButtonElement | null>(null);
  const cellBgBtnRef = useRef<HTMLButtonElement | null>(null);
  const rowHeightBtnRef = useRef<HTMLButtonElement | null>(null);
  const colWidthBtnRef = useRef<HTMLButtonElement | null>(null);
  const bordersBtnRef = useRef<HTMLButtonElement | null>(null);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      FontFamilyExtension,
      FontSizeExtension,
      Callout,
      IndentExtension,
      SpacingExtension,
      CustomTable.configure({
        resizable: true,
        handleWidth: 8,
        cellMinWidth: 45,
        lastColumnResizable: true,
        View: EditorialTableView,
        shouldDragSelectCells: () => multiSelectTableModeRef.current,
        HTMLAttributes: {
          class: 'editorial-table',
        },
      }),
      CustomTableRow,
      CustomTableHeader,
      CustomTableCell,
      LinkExtension.configure({
        openOnClick: false,
      }),
      ResizableImage,
      TextAlign.configure({
        types: ['heading', 'paragraph'],
      }),
    ],
    content: content || '<p>Start writing your high-impact blog article...</p>',
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class:
          'min-h-[500px] p-4 sm:p-6 outline-none focus:outline-none ring-0 focus:ring-0 text-slate-900 dark:text-slate-200 border-0 focus:border-0 focus:shadow-none',
      },
      transformPastedHTML(html) {
        if (!html || !/<table/i.test(html) || typeof window === 'undefined') return html;
        try {
          const doc = new DOMParser().parseFromString(html, 'text/html');
          doc.querySelectorAll('table').forEach((tbl) => {
            tbl.removeAttribute('style');
            tbl.removeAttribute('width');
            tbl.removeAttribute('height');
            tbl.removeAttribute('border');
            tbl.removeAttribute('cellpadding');
            tbl.removeAttribute('cellspacing');
            tbl.setAttribute('data-borders', 'all');
            tbl.querySelectorAll('col, colgroup').forEach((c) => {
              c.removeAttribute('style');
              c.removeAttribute('width');
            });
            tbl.querySelectorAll('tr, td, th').forEach((el) => {
              el.removeAttribute('style');
              el.removeAttribute('width');
              el.removeAttribute('height');
              el.removeAttribute('bgcolor');
              el.removeAttribute('colwidth');
            });
          });
          return doc.body.innerHTML;
        } catch {
          return html;
        }
      },
    },
    onUpdate: ({ editor }) => {
      onChange(editor.getHTML());
    },
  });

  // Synchronize externally restored or loaded content into the TipTap canvas
  useEffect(() => {
    if (editor && content && content !== editor.getHTML()) {
      editor.commands.setContent(content, { emitUpdate: false });
    }
  }, [editor, content]);

  useEffect(() => {
    multiSelectTableModeRef.current = multiSelectTableMode;
    if (!multiSelectTableMode) {
      multiSelectAnchorPosRef.current = null;
    } else if (editor) {
      const $cell = cellAround(editor.state.selection.$from);
      multiSelectAnchorPosRef.current = $cell ? $cell.pos : null;
    }
  }, [multiSelectTableMode, editor]);

  // Typography helpers (preserve both TextSelection and multi-cell CellSelection across mobile/desktop taps)
  const recordSelection = () => {
    if (editor) {
      savedSelectionBookmarkRef.current = editor.state.selection.getBookmark();
    }
  };

  const restoreSavedSelectionChain = () => {
    if (!editor) return null;
    let chain = editor.chain().focus();
    const bookmark = savedSelectionBookmarkRef.current;
    if (bookmark) {
      try {
        const resolved = bookmark.resolve(editor.state.doc);
        chain = chain.command(({ tr }) => {
          tr.setSelection(resolved);
          return true;
        });
      } catch {}
    }
    return chain;
  };

  const activeFontFamilyAttr = editor?.getAttributes('fontFamily')?.fontFamily as string | undefined;
  const currentFontFamily = activeFontFamilyAttr
    ? BLOG_FONT_FAMILIES.find((f) =>
        f.value.toLowerCase().includes(activeFontFamilyAttr.toLowerCase()) ||
        activeFontFamilyAttr.toLowerCase().includes(f.shortName.toLowerCase())
      ) || {
        name: activeFontFamilyAttr,
        shortName: activeFontFamilyAttr,
        value: activeFontFamilyAttr,
        fontFamily: activeFontFamilyAttr,
        category: 'Custom',
        description: 'Applied font family',
      }
    : BLOG_FONT_FAMILIES[0];

  const activeFontSizeAttr = editor?.getAttributes('fontSize')?.fontSize as string | undefined;
  const currentFontSize = activeFontSizeAttr || '16px';

  const applyFontFamily = (familyValue: string) => {
    if (!editor) return;
    const chain = restoreSavedSelectionChain();
    if (!chain) return;

    const bookmark = savedSelectionBookmarkRef.current;
    let resolvedSel = editor.state.selection;
    if (bookmark) {
      try {
        resolvedSel = bookmark.resolve(editor.state.doc);
      } catch {}
    }
    const isCellSel = resolvedSel instanceof CellSelection;

    if (!familyValue || familyValue === 'default' || familyValue === 'inherit') {
      if (!isCellSel && resolvedSel.empty) {
        const { $from } = resolvedSel;
        const start = $from.start();
        const end = $from.end();
        if (end > start) {
          chain.setTextSelection({ from: start, to: end }).unsetMark('fontFamily').run();
          savedSelectionBookmarkRef.current = null;
          setShowFontMenu(false);
          return;
        }
      }
      chain.unsetMark('fontFamily').run();
      savedSelectionBookmarkRef.current = null;
      setShowFontMenu(false);
      return;
    }

    if (!isCellSel && resolvedSel.empty) {
      const { $from } = resolvedSel;
      const start = $from.start();
      const end = $from.end();
      if (end > start) {
        chain
          .setTextSelection({ from: start, to: end })
          .setMark('fontFamily', { fontFamily: familyValue })
          .run();
        savedSelectionBookmarkRef.current = null;
        setShowFontMenu(false);
        return;
      }
    }

    chain.setMark('fontFamily', { fontFamily: familyValue }).run();
    savedSelectionBookmarkRef.current = null;
    setShowFontMenu(false);
  };

  const applyFontSize = (sizeValue: string) => {
    if (!editor) return;
    const chain = restoreSavedSelectionChain();
    if (!chain) return;

    const bookmark = savedSelectionBookmarkRef.current;
    let resolvedSel = editor.state.selection;
    if (bookmark) {
      try {
        resolvedSel = bookmark.resolve(editor.state.doc);
      } catch {}
    }
    const isCellSel = resolvedSel instanceof CellSelection;

    if (!sizeValue || sizeValue === 'default' || sizeValue === 'inherit') {
      if (!isCellSel && resolvedSel.empty) {
        const { $from } = resolvedSel;
        const start = $from.start();
        const end = $from.end();
        if (end > start) {
          chain.setTextSelection({ from: start, to: end }).unsetMark('fontSize').run();
          savedSelectionBookmarkRef.current = null;
          setShowFontSizeMenu(false);
          return;
        }
      }
      chain.unsetMark('fontSize').run();
      savedSelectionBookmarkRef.current = null;
      setShowFontSizeMenu(false);
      return;
    }

    if (!isCellSel && resolvedSel.empty) {
      const { $from } = resolvedSel;
      const start = $from.start();
      const end = $from.end();
      if (end > start) {
        chain
          .setTextSelection({ from: start, to: end })
          .setMark('fontSize', { fontSize: sizeValue })
          .run();
        savedSelectionBookmarkRef.current = null;
        setShowFontSizeMenu(false);
        return;
      }
    }

    chain.setMark('fontSize', { fontSize: sizeValue }).run();
    savedSelectionBookmarkRef.current = null;
    setShowFontSizeMenu(false);
  };

  const stepFontSize = (delta: number) => {
    if (!editor) return;
    const currentAttr = editor.getAttributes('fontSize').fontSize as string | undefined;
    const currentPx = currentAttr ? parseInt(currentAttr, 10) : 16;
    const validSizes = [12, 14, 16, 18, 20, 24, 28, 32, 36];

    let nextPx: number;
    if (delta > 0) {
      nextPx = validSizes.find((s) => s > currentPx) || Math.min(48, currentPx + 2);
    } else {
      nextPx = [...validSizes].reverse().find((s) => s < currentPx) || Math.max(10, currentPx - 2);
    }
    applyFontSize(`${nextPx}px`);
  };

  const setLink = () => {
    if (!editor) return;
    const previousUrl = editor.getAttributes('link').href;
    const url = window.prompt('Enter URL:', previousUrl);
    if (url === null) return;
    if (url === '') {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editor) return;

    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = (ev) => {
          const res = ev.target?.result as string;
          if (!res) return resolve('');
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            let width = img.width;
            let height = img.height;
            const maxW = 1000;
            if (width > maxW) {
              height = Math.round((height * maxW) / width);
              width = maxW;
            }
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) return resolve(res);
            ctx.drawImage(img, 0, 0, width, height);
            let out = canvas.toDataURL('image/webp', 0.8);
            if (!out.startsWith('data:image/webp')) {
              out = canvas.toDataURL('image/jpeg', 0.8);
            }
            resolve(out);
          };
          img.onerror = () => resolve(res);
          img.src = res;
        };
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
      });

      if (dataUrl && editor) {
        editor.chain().focus().setImage({ src: dataUrl }).run();
        setShowImageModal(false);
      }
    } catch (err) {
      console.error('Upload error:', err);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const addImageUrl = () => {
    if (imageUrl && editor) {
      editor.chain().focus().setImage({ src: imageUrl }).run();
      setImageUrl('');
      setShowImageModal(false);
    }
  };

  const handleIndent = (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!editor) return;

    // 1. If inside a list and can sink to a sub-list (2nd+ item):
    if (editor.can().sinkListItem('listItem')) {
      editor.chain().focus().sinkListItem('listItem').run();
      return;
    }

    // 2. If inside a list on 1st item: split and sink to create child item:
    if (editor.isActive('bulletList') || editor.isActive('orderedList')) {
      const splitAndSunk = editor.chain().focus().splitListItem('listItem').sinkListItem('listItem').run();
      if (splitAndSunk) return;
    }

    // 3. Paragraph / Heading / Blockquote Indentation:
    const currentIndent =
      editor.getAttributes('paragraph').indent ||
      editor.getAttributes('heading').indent ||
      editor.getAttributes('blockquote').indent ||
      0;

    if (currentIndent < 6) {
      editor
        .chain()
        .focus()
        .updateAttributes('paragraph', { indent: currentIndent + 1 })
        .updateAttributes('heading', { indent: currentIndent + 1 })
        .updateAttributes('blockquote', { indent: currentIndent + 1 })
        .run();
    }
  };

  const handleOutdent = (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!editor) return;

    // 1. If inside a nested sub-list (e.g. 'a.' -> '2.'):
    if (editor.can().liftListItem('listItem')) {
      editor.chain().focus().liftListItem('listItem').run();
      return;
    }

    // 2. If inside a top-level list item (e.g. '1.'): lift completely out to normal paragraph:
    if (editor.isActive('orderedList')) {
      editor.chain().focus().toggleOrderedList().run();
      return;
    }
    if (editor.isActive('bulletList')) {
      editor.chain().focus().toggleBulletList().run();
      return;
    }

    // 3. Decrease paragraph / heading / blockquote indent:
    const currentIndent =
      editor.getAttributes('paragraph').indent ||
      editor.getAttributes('heading').indent ||
      editor.getAttributes('blockquote').indent ||
      0;

    if (currentIndent > 0) {
      editor
        .chain()
        .focus()
        .updateAttributes('paragraph', { indent: currentIndent - 1 })
        .updateAttributes('heading', { indent: currentIndent - 1 })
        .updateAttributes('blockquote', { indent: currentIndent - 1 })
        .run();
    }
  };

  const activeLineHeight =
    (editor?.getAttributes('paragraph')?.lineHeight as string | undefined) ||
    (editor?.getAttributes('heading')?.lineHeight as string | undefined) ||
    (editor?.getAttributes('blockquote')?.lineHeight as string | undefined) ||
    (editor?.getAttributes('listItem')?.lineHeight as string | undefined) ||
    'default';

  const activeParagraphSpacing =
    (editor?.getAttributes('paragraph')?.paragraphSpacing as string | undefined) ??
    (editor?.getAttributes('heading')?.paragraphSpacing as string | undefined) ??
    (editor?.getAttributes('blockquote')?.paragraphSpacing as string | undefined) ??
    (editor?.getAttributes('listItem')?.paragraphSpacing as string | undefined) ??
    'default';

  const applySpacingChanges = (
    changes: { lineHeight?: string | null; paragraphSpacing?: string | null },
    scopeOverride?: 'selection' | 'all'
  ) => {
    if (!editor) return;
    const effectiveScope = scopeOverride || spacingScope;

    if (effectiveScope === 'all') {
      const { state, dispatch } = editor.view;
      let tr = state.tr;
      const targetSet = new Set(SPACING_NODE_TYPES);
      state.doc.descendants((node, pos) => {
        if (targetSet.has(node.type.name)) {
          tr = tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            ...changes,
          });
        }
      });
      dispatch(tr);
      return;
    }

    let chain = restoreSavedSelectionChain() || editor.chain().focus();
    for (const nodeType of SPACING_NODE_TYPES) {
      chain = chain.updateAttributes(nodeType, changes);
    }
    chain.run();
    savedSelectionBookmarkRef.current = null;
  };

  const applyLineHeight = (val: string) => {
    const resolved = val === 'default' ? null : val;
    applySpacingChanges({ lineHeight: resolved });
  };

  const applyParagraphSpacing = (val: string) => {
    const resolved = val === 'default' ? null : val;
    applySpacingChanges({ paragraphSpacing: resolved });
  };

  const applySpacingPreset = (lh: string, ps: string) => {
    applySpacingChanges({
      lineHeight: lh === 'default' ? null : lh,
      paragraphSpacing: ps === 'default' ? null : ps,
    });
    setShowSpacingMenu(false);
  };

  const insertTable = (r?: number, c?: number, withHeader = true) => {
    if (!editor) return;
    const rows = r ?? Math.max(1, Math.min(tableRows, 50));
    const cols = c ?? Math.max(1, Math.min(tableCols, 20));
    editor
      .chain()
      .focus()
      .insertTable({ rows, cols, withHeaderRow: withHeader })
      .run();
    setShowTableModal(false);
  };

  const mergeInlineCss = (existingStyle: string, stripRegexes: RegExp[], appendCss: string) => {
    let cleaned = existingStyle || '';
    for (const rx of stripRegexes) {
      cleaned = cleaned.replace(rx, '');
    }
    cleaned = cleaned.replace(/\s*;\s*;+/g, ';').trim();
    if (cleaned && !cleaned.endsWith(';')) cleaned += ';';
    if (!appendCss) return cleaned;
    return cleaned ? `${cleaned} ${appendCss}`.trim() : appendCss.trim();
  };

  useEffect(() => {
    copiedFormatRef.current = copiedFormat;
  }, [copiedFormat]);

  const extractCellBgFromSelection = (): string | null => {
    if (!editor) return null;
    const { selection, doc } = editor.state;
    const $cell = cellAround(selection.$from);
    if (!$cell) return null;
    const cellNode = doc.nodeAt($cell.pos);
    const style = String(cellNode?.attrs?.style || '');
    const m = style.match(/background(?:-color)?\s*:\s*([^;]+)/i);
    return m ? m[1].trim() : null;
  };

  const toggleFormatPainter = () => {
    if (!editor) return;
    if (copiedFormat) {
      setCopiedFormat(null);
      return;
    }

    if (savedSelectionBookmarkRef.current) {
      try {
        const resolved = savedSelectionBookmarkRef.current.resolve(editor.state.doc);
        editor.view.dispatch(editor.state.tr.setSelection(resolved));
      } catch {}
    }

    const attrsFont = editor.getAttributes('fontFamily')?.fontFamily || null;
    const attrsSize = editor.getAttributes('fontSize')?.fontSize || null;
    let align: string | null = null;
    let lh: string | null = null;
    let ps: string | null = null;
    for (const nt of ['paragraph', 'heading']) {
      const a = editor.getAttributes(nt);
      if (a?.textAlign && !align) align = a.textAlign;
      if (a?.lineHeight && !lh) lh = a.lineHeight;
      if (a?.paragraphSpacing && !ps) ps = a.paragraphSpacing;
    }

    const spec: CopiedFormatSpec = {
      fontFamily: attrsFont,
      fontSize: attrsSize,
      bold: editor.isActive('bold'),
      italic: editor.isActive('italic'),
      underline: editor.isActive('underline'),
      strike: editor.isActive('strike'),
      textAlign: align,
      lineHeight: lh,
      paragraphSpacing: ps,
      cellBackground: extractCellBgFromSelection(),
    };
    setCopiedFormat(spec);
    savedSelectionBookmarkRef.current = null;
  };

  const applyFormatPainterSpec = (spec: CopiedFormatSpec) => {
    if (!editor) return;
    const { state } = editor;
    const sel = state.selection;
    const isCellSel = sel instanceof CellSelection;

    let chain = editor.chain().focus();

    if (!isCellSel && sel.empty) {
      const { $from } = sel;
      const start = $from.start();
      const end = $from.end();
      if (end > start) {
        chain = chain.setTextSelection({ from: start, to: end });
      }
    }

    chain = spec.fontFamily
      ? chain.setMark('fontFamily', { fontFamily: spec.fontFamily })
      : chain.unsetMark('fontFamily');
    chain = spec.fontSize
      ? chain.setMark('fontSize', { fontSize: spec.fontSize })
      : chain.unsetMark('fontSize');
    chain = spec.bold ? chain.setBold() : chain.unsetBold();
    chain = spec.italic ? chain.setItalic() : chain.unsetItalic();
    chain = spec.underline ? chain.setUnderline() : chain.unsetUnderline();
    chain = spec.strike ? chain.setStrike() : chain.unsetStrike();

    if (spec.textAlign) {
      chain = chain.setTextAlign(spec.textAlign as 'left' | 'center' | 'right' | 'justify');
    } else {
      chain = chain.unsetTextAlign();
    }

    for (const nodeType of ['paragraph', 'heading', 'listItem', 'blockquote']) {
      chain = chain.updateAttributes(nodeType, {
        lineHeight: spec.lineHeight || null,
        paragraphSpacing: spec.paragraphSpacing || null,
      });
    }

    chain.run();

    if (isInTable(editor.state) && spec.cellBackground !== undefined) {
      applyCellBackground(spec.cellBackground);
    }

    setCopiedFormat(null);
  };

  const resolveTableState = () => {
    if (!editor) return null;
    if (isInTable(editor.state)) return editor.state;
    const bookmark = savedSelectionBookmarkRef.current;
    if (bookmark) {
      try {
        const resolved = bookmark.resolve(editor.state.doc);
        const tr = editor.state.tr.setSelection(resolved);
        editor.view.dispatch(tr);
        if (isInTable(editor.view.state)) return editor.view.state;
      } catch {}
    }
    return null;
  };

  const computeRowPaddingY = (h: number) => {
    if (h <= 34) return 2;
    if (h <= 46) return 5;
    return Math.min(20, Math.round((h - 24) / 3));
  };

  const syncRowHeightInputFromSelection = () => {
    if (!editor) return;
    try {
      const state = resolveTableState() || editor.view.state;
      if (!isInTable(state)) return;
      const rect = selectedRect(state);
      const cellOffset = rect.map.map[rect.top * rect.map.width + rect.left];
      const cellDom = editor.view.nodeDOM(rect.tableStart + cellOffset) as HTMLElement | null;
      const trEl = cellDom?.closest('tr');
      if (trEl) {
        const h = Math.max(24, Math.round(trEl.getBoundingClientRect().height));
        setCustomRowHeightInput(String(h));
      }
    } catch {}
  };

  const syncColWidthInputFromSelection = () => {
    if (!editor) return;
    try {
      const state = resolveTableState() || editor.view.state;
      if (!isInTable(state)) return;
      const rect = selectedRect(state);
      const cellOffset = rect.map.map[rect.top * rect.map.width + rect.left];
      const cellNode = state.doc.nodeAt(rect.tableStart + cellOffset);
      const attrW = Array.isArray(cellNode?.attrs?.colwidth) ? Number(cellNode.attrs.colwidth[0]) : 0;
      if (attrW > 0) {
        setCustomColWidthInput(String(Math.round(attrW)));
        return;
      }
      const cellDom = editor.view.nodeDOM(rect.tableStart + cellOffset) as HTMLElement | null;
      if (cellDom) {
        setCustomColWidthInput(String(Math.max(45, Math.round(cellDom.getBoundingClientRect().width))));
      }
    } catch {}
  };

  const applyRowHeight = (
    heightPx: number,
    applyToAll = false,
    explicitTarget?: { tableStart: number; rowIndex: number }
  ) => {
    if (!editor) return;
    const isAuto = heightPx <= 0;
    const h = isAuto ? 0 : Math.max(24, Math.min(400, Math.round(heightPx)));
    const paddingY = isAuto ? 0 : computeRowPaddingY(h);
    const heightStyle = isAuto
      ? ''
      : `height: ${h}px; padding-top: ${paddingY}px; padding-bottom: ${paddingY}px;`;
    const heightStrips = [/(min-|max-)?height\s*:\s*[^;]+;?/gi, /padding-(top|bottom)\s*:\s*[^;]+;?/gi];

    const state = resolveTableState() || editor.view.state;
    const { dispatch } = editor.view;
    const bookmark = state.selection.getBookmark();
    let tr = state.tr;

    if (explicitTarget) {
      const tableNode = state.doc.nodeAt(explicitTarget.tableStart - 1);
      if (tableNode && tableNode.type.name === 'table') {
        const startRow = applyToAll ? 0 : explicitTarget.rowIndex;
        const endRow = applyToAll ? tableNode.childCount - 1 : explicitTarget.rowIndex;

        let curRowPos = explicitTarget.tableStart;
        for (let r = 0; r < tableNode.childCount; r++) {
          const rowNode = tableNode.child(r);
          if (r >= startRow && r <= endRow) {
            tr = tr.setNodeMarkup(curRowPos, undefined, {
              ...rowNode.attrs,
              style: isAuto ? null : `height: ${h}px;`,
            });
            let curCellPos = curRowPos + 1;
            for (let c = 0; c < rowNode.childCount; c++) {
              const cellNode = rowNode.child(c);
              const newStyle = mergeInlineCss(String(cellNode.attrs.style || ''), heightStrips, heightStyle);
              tr = tr.setNodeMarkup(curCellPos, undefined, {
                ...cellNode.attrs,
                style: newStyle || null,
              });
              curCellPos += cellNode.nodeSize;
            }
          }
          curRowPos += rowNode.nodeSize;
        }
        try {
          tr.setSelection(bookmark.resolve(tr.doc));
        } catch {}
        dispatch(tr);
        return;
      }
    }

    if (isInTable(state)) {
      const rect = selectedRect(state);
      const startRow = applyToAll ? 0 : rect.top;
      const endRow = applyToAll ? rect.map.height - 1 : rect.bottom - 1;

      let curRowPos = rect.tableStart;
      for (let r = 0; r < rect.table.childCount; r++) {
        const rowNode = rect.table.child(r);
        if (r >= startRow && r <= endRow) {
          tr = tr.setNodeMarkup(curRowPos, undefined, {
            ...rowNode.attrs,
            style: isAuto ? null : `height: ${h}px;`,
          });
          let curCellPos = curRowPos + 1;
          for (let c = 0; c < rowNode.childCount; c++) {
            const cellNode = rowNode.child(c);
            const newStyle = mergeInlineCss(String(cellNode.attrs.style || ''), heightStrips, heightStyle);
            tr = tr.setNodeMarkup(curCellPos, undefined, {
              ...cellNode.attrs,
              style: newStyle || null,
            });
            curCellPos += cellNode.nodeSize;
          }
        }
        curRowPos += rowNode.nodeSize;
      }

      try {
        tr.setSelection(bookmark.resolve(tr.doc));
      } catch {}
      dispatch(tr);
      return;
    }

    editor.chain().focus().setCellAttribute('style', heightStyle || null).run();
  };

  const applyColWidth = (widthPx: number) => {
    if (!editor) return;
    const state = resolveTableState();
    if (!state) return;

    const { dispatch } = editor.view;
    const bookmark = state.selection.getBookmark();
    const w = widthPx > 0 ? Math.max(45, Math.min(800, Math.round(widthPx))) : 0;
    const widthStrips = [/(min-|max-)?width\s*:\s*[^;]+;?/gi];
    const tableStrips = [/(min-)?width\s*:\s*[^;]+;?/gi, /table-layout\s*:\s*[^;]+;?/gi];

    const rect = selectedRect(state);
    const tableNodePos = rect.tableStart - 1;
    let tr = state.tr;

    // Measure current DOM column widths so unresized columns keep exact pixel widths
    const measuredColWidths: number[] = [];
    try {
      const tableDom = editor.view.nodeDOM(tableNodePos) as HTMLElement | null;
      const actualTable = tableDom?.tagName === 'TABLE' ? tableDom : tableDom?.querySelector('table');
      const colEls = actualTable?.querySelectorAll('colgroup > col');
      const firstRowCells = actualTable?.querySelectorAll('tbody > tr:first-child > th, tbody > tr:first-child > td');
      for (let c = 0; c < rect.map.width; c++) {
        const colW = colEls?.[c] ? Math.round((colEls[c] as HTMLElement).getBoundingClientRect().width) : 0;
        const cellW = firstRowCells?.[c] ? Math.round((firstRowCells[c] as HTMLElement).getBoundingClientRect().width) : 0;
        measuredColWidths.push(Math.max(45, colW || cellW || 150));
      }
    } catch {}

    if (w <= 0) {
      // Reset to Auto Equal Fit (100%)
      const seen = new Set<number>();
      for (let r = 0; r < rect.map.height; r++) {
        for (let c = 0; c < rect.map.width; c++) {
          const cellAbsPos = rect.tableStart + rect.map.map[r * rect.map.width + c];
          if (seen.has(cellAbsPos)) continue;
          seen.add(cellAbsPos);
          const cellNode = tr.doc.nodeAt(cellAbsPos);
          if (!cellNode) continue;
          const newStyle = mergeInlineCss(String(cellNode.attrs.style || ''), widthStrips, '');
          tr = tr.setNodeMarkup(cellAbsPos, undefined, {
            ...cellNode.attrs,
            colwidth: null,
            style: newStyle || null,
          });
        }
      }
      const nextTableStyle = mergeInlineCss(String(rect.table.attrs.style || ''), tableStrips, '');
      tr = tr.setNodeMarkup(tableNodePos, undefined, {
        ...rect.table.attrs,
        style: nextTableStyle || null,
      });
    } else {
      // Determine target pixel width for every column 0..map.width-1
      const colWidths: number[] = [];
      for (let c = 0; c < rect.map.width; c++) {
        if (c >= rect.left && c < rect.right) {
          colWidths[c] = w;
        } else {
          const sampleAbsPos = rect.tableStart + rect.map.map[c];
          const sampleNode = tr.doc.nodeAt(sampleAbsPos);
          const existingW = Array.isArray(sampleNode?.attrs?.colwidth) ? Number(sampleNode.attrs.colwidth[0]) : 0;
          colWidths[c] = existingW > 0 ? existingW : (measuredColWidths[c] || 150);
        }
      }

      // Write ONLY `colwidth` array (never inline min/max-width on td/th so border dragging stays smooth)
      const seen = new Set<number>();
      for (let r = 0; r < rect.map.height; r++) {
        for (let c = 0; c < rect.map.width; c++) {
          const cellOffset = rect.map.map[r * rect.map.width + c];
          const cellAbsPos = rect.tableStart + cellOffset;
          if (seen.has(cellAbsPos)) continue;
          seen.add(cellAbsPos);
          const cellNode = tr.doc.nodeAt(cellAbsPos);
          if (!cellNode) continue;
          const colspan = cellNode.attrs.colspan || 1;
          const startCol = rect.map.colCount(cellOffset);
          const colwidthArr: number[] = [];
          for (let j = 0; j < colspan; j++) {
            colwidthArr.push(colWidths[startCol + j] || w);
          }
          const newStyle = mergeInlineCss(String(cellNode.attrs.style || ''), widthStrips, '');
          tr = tr.setNodeMarkup(cellAbsPos, undefined, {
            ...cellNode.attrs,
            colwidth: colwidthArr,
            style: newStyle || null,
          });
        }
      }

      const totalTableWidth = colWidths.reduce((sum, cw) => sum + cw, 0);
      const tableCss = `table-layout: fixed; width: ${totalTableWidth}px; min-width: ${totalTableWidth}px;`;
      const nextTableStyle = mergeInlineCss(String(rect.table.attrs.style || ''), tableStrips, tableCss);
      tr = tr.setNodeMarkup(tableNodePos, undefined, {
        ...rect.table.attrs,
        style: nextTableStyle,
      });
    }

    try {
      tr.setSelection(bookmark.resolve(tr.doc));
    } catch {}
    dispatch(tr);
  };

  const applyTableBorders = (borderMode: 'all' | 'horizontal' | 'outer' | 'none') => {
    if (!editor) return;
    const state = resolveTableState();
    if (!state) return;

    const { dispatch } = editor.view;
    const bookmark = state.selection.getBookmark();
    const rect = selectedRect(state);
    const tableNodePos = rect.tableStart - 1;
    let tr = state.tr.setNodeMarkup(tableNodePos, undefined, {
      ...rect.table.attrs,
      borderStyle: borderMode,
    });
    try {
      tr.setSelection(bookmark.resolve(tr.doc));
    } catch {}
    dispatch(tr);
    setShowBordersMenu(false);
  };

  const resetTableFormatting = () => {
    if (!editor) return;
    const state = resolveTableState();
    if (!state) return;

    const { dispatch } = editor.view;
    const bookmark = state.selection.getBookmark();
    const rect = selectedRect(state);
    const tableNodePos = rect.tableStart - 1;
    let tr = state.tr;

    // Reset table wrapper attributes
    tr = tr.setNodeMarkup(tableNodePos, undefined, {
      ...rect.table.attrs,
      style: null,
      borderStyle: 'all',
    });

    // Reset every row & cell inline style and colwidth
    let curRowPos = rect.tableStart;
    for (let r = 0; r < rect.table.childCount; r++) {
      const rowNode = rect.table.child(r);
      if (rowNode.attrs?.style) {
        tr = tr.setNodeMarkup(curRowPos, undefined, {
          ...rowNode.attrs,
          style: null,
        });
      }
      let curCellPos = curRowPos + 1;
      for (let c = 0; c < rowNode.childCount; c++) {
        const cellNode = rowNode.child(c);
        tr = tr.setNodeMarkup(curCellPos, undefined, {
          ...cellNode.attrs,
          colwidth: null,
          style: null,
        });
        curCellPos += cellNode.nodeSize;
      }
      curRowPos += rowNode.nodeSize;
    }

    try {
      tr.setSelection(bookmark.resolve(tr.doc));
    } catch {}
    dispatch(tr);
    setCustomRowHeightInput('44');
    setCustomColWidthInput('auto');
  };

  const applyCellBackground = (bgColor: string | null) => {
    if (!editor) return;
    const { state, dispatch } = editor.view;
    if (!isInTable(state)) return;

    const bookmark = state.selection.getBookmark();
    const bgStrips = [/background(-color)?\s*:\s*[^;]+;?/gi];
    const appendCss = bgColor ? `background-color: ${bgColor};` : '';
    let tr = state.tr;

    if (state.selection instanceof CellSelection) {
      state.selection.forEachCell((cellNode, pos) => {
        const newStyle = mergeInlineCss(String(cellNode.attrs.style || ''), bgStrips, appendCss);
        tr = tr.setNodeMarkup(pos, undefined, {
          ...cellNode.attrs,
          style: newStyle || null,
        });
      });
    } else {
      const $cell = cellAround(state.selection.$from);
      if ($cell) {
        const cellNode = state.doc.nodeAt($cell.pos);
        if (cellNode) {
          const newStyle = mergeInlineCss(String(cellNode.attrs.style || ''), bgStrips, appendCss);
          tr = tr.setNodeMarkup($cell.pos, undefined, {
            ...cellNode.attrs,
            style: newStyle || null,
          });
        }
      }
    }

    try {
      tr.setSelection(bookmark.resolve(tr.doc));
    } catch {}
    dispatch(tr);
    setShowCellBgMenu(false);
  };

  const selectTableCellsRange = (mode: 'row' | 'extendRow' | 'col' | 'extendCol' | 'all' | 'clear') => {
    if (!editor) return;
    const { state, dispatch } = editor.view;
    if (!isInTable(state)) return;

    const rect = selectedRect(state);
    const { map, table, tableStart } = rect;
    let top = rect.top;
    let bottom = rect.bottom - 1;
    let left = rect.left;
    let right = rect.right - 1;

    if (mode === 'clear') {
      const firstCellPos = tableStart + map.positionAt(top, left, table);
      const $pos = state.doc.resolve(firstCellPos + 1);
      editor.chain().focus().setTextSelection($pos.pos).run();
      setMultiSelectTableMode(false);
      return;
    }

    if (mode === 'row') {
      left = 0;
      right = map.width - 1;
    } else if (mode === 'extendRow') {
      bottom = Math.min(map.height - 1, bottom + 1);
    } else if (mode === 'col') {
      top = 0;
      bottom = map.height - 1;
    } else if (mode === 'extendCol') {
      right = Math.min(map.width - 1, right + 1);
    } else if (mode === 'all') {
      top = 0;
      left = 0;
      bottom = map.height - 1;
      right = map.width - 1;
    }

    const anchorPos = tableStart + map.positionAt(top, left, table);
    const headPos = tableStart + map.positionAt(bottom, right, table);
    const cellSel = CellSelection.create(state.doc, anchorPos, headPos);
    dispatch(state.tr.setSelection(cellSel));
    editor.view.focus();
  };

  // Compute active multi-cell selection summary for Table Tools badge
  const tableSelectionSummary = React.useMemo(() => {
    if (!editor || !editor.isActive('table')) return null;
    const { selection } = editor.state;
    if (selection instanceof CellSelection) {
      const rect = selectedRect(editor.state);
      const rows = rect.bottom - rect.top;
      const cols = rect.right - rect.left;
      let cells = 0;
      selection.forEachCell(() => {
        cells++;
      });
      return { isMulti: true, rows, cols, cells };
    }
    return { isMulti: false, rows: 1, cols: 1, cells: 1 };
  }, [editor, editor?.state.selection]);

  const setCellHeightPreset = (preset: 'compact' | 'normal' | 'spacious' | 'tall') => {
    let px = 44;
    if (preset === 'compact') px = 32;
    else if (preset === 'spacious') px = 60;
    else if (preset === 'tall') px = 80;

    setCustomRowHeightInput(String(px));
    applyRowHeight(px, applyRowToAll);
    setShowRowHeightMenu(false);
  };

  const setColumnWidthPreset = (preset: 'auto' | 'compact' | 'medium' | 'wide') => {
    let widthPx = 0;
    if (preset === 'compact') widthPx = 110;
    else if (preset === 'medium') widthPx = 180;
    else if (preset === 'wide') widthPx = 280;

    setCustomColWidthInput(widthPx > 0 ? String(widthPx) : 'auto');
    applyColWidth(widthPx);
    setShowColWidthMenu(false);
  };

  // Interactive mouse drag handler for table row heights, column drag badge, & Multi-Select click/drag guard
  useEffect(() => {
    if (!editor || !editor.view || !editor.view.dom) return;
    const dom = editor.view.dom;

    let isDraggingRow = false;
    let targetRow: HTMLTableRowElement | null = null;
    let targetTableStart: number | null = null;
    let targetRowIndex = -1;
    let startY = 0;
    let startHeight = 0;
    let hoveredRow: HTMLTableRowElement | null = null;
    let downCoords: { x: number; y: number } | null = null;
    let draggedColCellOffset: number | null = null;

    const clearRowHover = () => {
      if (hoveredRow) {
        hoveredRow.classList.remove('row-resize-hover');
        hoveredRow = null;
      }
      if (!isDraggingRow && dom.style.cursor === 'row-resize') {
        dom.style.cursor = '';
      }
    };

    const resolveRowEdgeTarget = (e: MouseEvent): HTMLTableRowElement | null => {
      const cell = (e.target as HTMLElement)?.closest('td, th') as HTMLElement | null;
      if (!cell || !dom.contains(cell)) return null;

      const rect = cell.getBoundingClientRect();
      // Let vertical column-resize edge win near left/right borders
      if (e.clientX - rect.left <= 9 || rect.right - e.clientX <= 9) return null;

      // Bottom seam of current row
      if (rect.bottom - e.clientY >= -4 && rect.bottom - e.clientY <= 4) {
        return cell.closest('tr');
      }
      // Top seam of rows 1..N adjusts the row directly above
      if (e.clientY - rect.top >= -3 && e.clientY - rect.top <= 3) {
        const curTr = cell.closest('tr');
        if (curTr && curTr.previousElementSibling?.tagName === 'TR') {
          return curTr.previousElementSibling as HTMLTableRowElement;
        }
      }
      return null;
    };

    const onDomMouseMove = (e: MouseEvent) => {
      if (isDraggingRow) return;

      // Check if ProseMirror columnResizing is currently active/dragging
      const resizeState = columnResizingPluginKey.getState(editor.view.state);
      if (resizeState && resizeState.activeHandle > -1) {
        clearRowHover();
        return;
      }

      const edgeRow = resolveRowEdgeTarget(e);
      if (edgeRow) {
        if (hoveredRow && hoveredRow !== edgeRow) {
          hoveredRow.classList.remove('row-resize-hover');
        }
        hoveredRow = edgeRow;
        hoveredRow.classList.add('row-resize-hover');
        dom.style.cursor = 'row-resize';
      } else {
        clearRowHover();
      }
    };

    const onWindowMouseMove = (e: MouseEvent) => {
      if (isDraggingRow && targetRow) {
        const deltaY = e.clientY - startY;
        const newHeight = Math.max(24, Math.min(400, Math.round(startHeight + deltaY)));
        const padY = computeRowPaddingY(newHeight);
        targetRow.style.height = `${newHeight}px`;
        const cells = targetRow.querySelectorAll('th, td');
        cells.forEach((cell) => {
          const el = cell as HTMLElement;
          el.style.height = `${newHeight}px`;
          el.style.minHeight = '';
          el.style.paddingTop = `${padY}px`;
          el.style.paddingBottom = `${padY}px`;
        });
        setResizeBadge({ label: `Height: ${newHeight}px`, x: e.clientX + 12, y: e.clientY - 28 });
        return;
      }

      // Live width readout while ProseMirror columnResizing drag is active
      if (draggedColCellOffset !== null) {
        const resizeState = columnResizingPluginKey.getState(editor.view.state);
        if (resizeState?.dragging) {
          try {
            const cellDom = editor.view.nodeDOM(draggedColCellOffset) as HTMLElement | null;
            const tableEl = cellDom?.closest('table');
            if (cellDom && tableEl) {
              const rect = cellDom.getBoundingClientRect();
              setResizeBadge({
                label: `Width: ${Math.max(45, Math.round(rect.width))}px`,
                x: e.clientX + 12,
                y: e.clientY - 28,
              });
            }
          } catch {}
        }
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      downCoords = { x: e.clientX, y: e.clientY };

      const resizeState = columnResizingPluginKey.getState(editor.view.state);
      if (resizeState && resizeState.activeHandle > -1) {
        draggedColCellOffset = resizeState.activeHandle;
        return;
      }

      const edgeRow = resolveRowEdgeTarget(e);
      if (edgeRow) {
        e.preventDefault();
        e.stopPropagation();
        isDraggingRow = true;
        targetRow = edgeRow;
        hoveredRow = edgeRow;
        hoveredRow.classList.add('row-resize-hover');
        startY = e.clientY;
        startHeight = targetRow.getBoundingClientRect().height;
        targetTableStart = null;
        targetRowIndex = -1;

        try {
          const firstCell = targetRow.querySelector('td, th');
          if (firstCell) {
            const rawPos = editor.view.posAtDOM(firstCell, 0);
            const $cell = cellAround(editor.state.doc.resolve(rawPos));
            if ($cell) {
              targetTableStart = $cell.start(-1);
              const tbl = targetRow.closest('table');
              targetRowIndex = tbl ? Array.from(tbl.rows).indexOf(targetRow) : -1;
            }
          }
        } catch {}

        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'row-resize';
        setResizeBadge({
          label: `Height: ${Math.round(startHeight)}px`,
          x: e.clientX + 12,
          y: e.clientY - 28,
        });
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (draggedColCellOffset !== null) {
        draggedColCellOffset = null;
        setResizeBadge(null);
      }

      if (isDraggingRow && targetRow) {
        const deltaY = e.clientY - startY;
        const finalHeight = Math.max(24, Math.min(400, Math.round(startHeight + deltaY)));
        const capturedTarget =
          targetTableStart !== null && targetRowIndex >= 0
            ? { tableStart: targetTableStart, rowIndex: targetRowIndex }
            : undefined;

        isDraggingRow = false;
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        clearRowHover();
        setResizeBadge(null);

        setCustomRowHeightInput(String(finalHeight));
        applyRowHeight(finalHeight, false, capturedTarget);
        targetRow = null;
        targetTableStart = null;
        targetRowIndex = -1;
      }
    };

    const onCellTapOrShiftClick = (e: MouseEvent) => {
      if (!multiSelectTableModeRef.current && !e.shiftKey) return;
      // If user dragged across multiple cells in Multi-Select mode, keep the dragged CellSelection
      if (downCoords && Math.hypot(e.clientX - downCoords.x, e.clientY - downCoords.y) > 5) {
        return;
      }

      const clickedEl = (e.target as HTMLElement)?.closest('td, th') as HTMLElement | null;
      if (!clickedEl || !dom.contains(clickedEl)) return;

      try {
        const rawPos = editor.view.posAtDOM(clickedEl, 0);
        const $resolved = editor.state.doc.resolve(rawPos);
        const $targetCell = cellAround($resolved);
        if (!$targetCell) return;

        let anchorPos = multiSelectAnchorPosRef.current;
        if (anchorPos === null || e.shiftKey) {
          const $curr = cellAround(editor.state.selection.$from);
          if ($curr && !multiSelectTableModeRef.current) {
            anchorPos = $curr.pos;
          }
        }

        if (anchorPos === null) {
          multiSelectAnchorPosRef.current = $targetCell.pos;
          return;
        }

        const $anchor = editor.state.doc.resolve(anchorPos);
        const anchorRect = $anchor.node(-1);
        const headRect = $targetCell.node(-1);
        if (!anchorRect || !headRect || anchorRect.type.name !== 'table' || anchorRect !== headRect) {
          multiSelectAnchorPosRef.current = $targetCell.pos;
          return;
        }

        e.preventDefault();
        const cellSel = CellSelection.create(editor.state.doc, anchorPos, $targetCell.pos);
        editor.view.dispatch(editor.state.tr.setSelection(cellSel));
      } catch {}
    };

    const onFormatPainterMouseUp = () => {
      if (!copiedFormatRef.current) return;
      const spec = copiedFormatRef.current;
      setTimeout(() => {
        if (copiedFormatRef.current) {
          applyFormatPainterSpec(spec);
        }
      }, 25);
    };

    dom.addEventListener('mousemove', onDomMouseMove);
    dom.addEventListener('mouseleave', clearRowHover);
    dom.addEventListener('mousedown', onMouseDown);
    dom.addEventListener('click', onCellTapOrShiftClick);
    dom.addEventListener('mouseup', onFormatPainterMouseUp);
    dom.addEventListener('touchend', onFormatPainterMouseUp);
    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    return () => {
      dom.removeEventListener('mousemove', onDomMouseMove);
      dom.removeEventListener('mouseleave', clearRowHover);
      dom.removeEventListener('mousedown', onMouseDown);
      dom.removeEventListener('click', onCellTapOrShiftClick);
      dom.removeEventListener('mouseup', onFormatPainterMouseUp);
      dom.removeEventListener('touchend', onFormatPainterMouseUp);
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [editor]);

  if (!editor) {
    return (
      <div className="h-64 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-500">
        Loading Rich Text Editor...
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 overflow-hidden shadow-sm flex flex-col h-[480px] sm:h-[580px] lg:h-[680px] max-h-[82vh]">
      {/* Editor Toolbar - Sticky / Fixed at Top with responsive horizontal scroll on mobile */}
      <div className="sticky top-0 z-30 shrink-0 p-2 sm:p-2.5 bg-slate-50 dark:bg-navy-950 border-b border-slate-200 dark:border-navy-800 flex items-center gap-1 overflow-x-auto no-scrollbar sm:flex-wrap sm:overflow-visible shadow-xs">
        {/* Typography Controls: Font Style & Font Size */}
        <div className="relative">
          <button
            ref={fontBtnRef}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              recordSelection();
            }}
            onClick={() => {
              recordSelection();
              setShowFontMenu(!showFontMenu);
              setShowFontSizeMenu(false);
              setShowSpacingMenu(false);
              setShowCardsMenu(false);
            }}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer touch-manipulation flex items-center gap-1.5 border ${
              showFontMenu || activeFontFamilyAttr
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border-amber-400'
                : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800'
            }`}
            title="Font Style / Family (Inter, Merriweather, Playfair, Lora, etc.)"
          >
            <Type className="w-3.5 h-3.5 text-amberBrand shrink-0" />
            <span className="max-w-[85px] sm:max-w-[110px] truncate" style={{ fontFamily: currentFontFamily.fontFamily }}>
              {currentFontFamily.shortName}
            </span>
            <ChevronDown className={`w-3 h-3 opacity-60 transition-transform ${showFontMenu ? 'rotate-180' : ''}`} />
          </button>

          <ToolbarPopover
            open={showFontMenu}
            anchorRef={fontBtnRef}
            onClose={() => setShowFontMenu(false)}
            widthPx={320}
            maxHeightPx={340}
            className="p-2 flex flex-col gap-1"
          >
                <div className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 border-b border-slate-100 dark:border-navy-800 flex items-center justify-between">
                  <span>Editorial Typography</span>
                  <span className="text-[10px] font-normal lowercase opacity-80">9 popular blog fonts</span>
                </div>

                {BLOG_FONT_FAMILIES.map((font) => {
                  const isSelected = font.value === 'default'
                    ? !activeFontFamilyAttr
                    : activeFontFamilyAttr?.toLowerCase().includes(font.shortName.toLowerCase()) || activeFontFamilyAttr === font.value;

                  return (
                    <button
                      key={font.name}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applyFontFamily(font.value)}
                      className={`w-full text-left p-2 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer group ${
                        isSelected
                          ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 font-bold'
                          : 'hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <div className="flex flex-col">
                        <span className="text-sm" style={{ fontFamily: font.fontFamily }}>
                          {font.name}
                        </span>
                        <span className="text-[10px] text-slate-400 dark:text-slate-500">
                          {font.description}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 dark:bg-navy-800 text-slate-500 dark:text-slate-400">
                          {font.category}
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-amberBrand shrink-0" />}
                      </div>
                    </button>
                  );
                })}
          </ToolbarPopover>
        </div>

        {/* Font Size Selector */}
        <div className="relative flex items-center">
          <button
            ref={fontSizeBtnRef}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              recordSelection();
            }}
            onClick={() => {
              recordSelection();
              setShowFontSizeMenu(!showFontSizeMenu);
              setShowFontMenu(false);
              setShowSpacingMenu(false);
              setShowCardsMenu(false);
            }}
            className={`px-2.5 py-1.5 rounded-l-lg text-xs font-semibold transition-all cursor-pointer touch-manipulation flex items-center gap-1 border border-r-0 ${
              showFontSizeMenu || activeFontSizeAttr
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border-amber-400'
                : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800'
            }`}
            title="Font Size (12px to 36px)"
          >
            <span className="font-mono font-bold">{currentFontSize}</span>
            <ChevronDown className={`w-3 h-3 opacity-60 transition-transform ${showFontSizeMenu ? 'rotate-180' : ''}`} />
          </button>

          {/* Quick step decrement/increment buttons */}
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              recordSelection();
            }}
            onClick={() => stepFontSize(-1)}
            className="px-1.5 py-1.5 text-xs font-bold border-y border-slate-300 dark:border-navy-700 bg-white dark:bg-navy-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-navy-800 transition-colors cursor-pointer touch-manipulation"
            title="Decrease Font Size (A-)"
          >
            A-
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              recordSelection();
            }}
            onClick={() => stepFontSize(1)}
            className="px-1.5 py-1.5 rounded-r-lg text-xs font-bold border border-l-0 border-slate-300 dark:border-navy-700 bg-white dark:bg-navy-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-navy-800 transition-colors cursor-pointer touch-manipulation"
            title="Increase Font Size (A+)"
          >
            A+
          </button>

          <ToolbarPopover
            open={showFontSizeMenu}
            anchorRef={fontSizeBtnRef}
            onClose={() => setShowFontSizeMenu(false)}
            widthPx={228}
            maxHeightPx={300}
            className="p-2 flex flex-col gap-1"
          >
                <div className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 border-b border-slate-100 dark:border-navy-800">
                  Font Sizes
                </div>

                {BLOG_FONT_SIZES.map((size) => {
                  const isSelected = size.value === 'default'
                    ? !activeFontSizeAttr
                    : activeFontSizeAttr === size.value;

                  return (
                    <button
                      key={size.value}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applyFontSize(size.value)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 font-bold'
                          : 'hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <span className="font-mono" style={{ fontSize: size.value === 'default' ? '14px' : Math.min(size.px, 20) + 'px' }}>
                        {size.label}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-slate-400 dark:text-slate-500">
                          {size.tag}
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-amberBrand shrink-0" />}
                      </div>
                    </button>
                  );
                })}
          </ToolbarPopover>
        </div>

        {/* Format Painter (Copy Formatting) */}
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            recordSelection();
          }}
          onClick={toggleFormatPainter}
          className={`px-2 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer touch-manipulation flex items-center gap-1 border ${
            copiedFormat
              ? 'bg-amberBrand text-navy-950 border-amber-500 shadow-xs'
              : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800'
          }`}
          title={
            copiedFormat
              ? 'Format Painter Active — tap or select text/cells to apply copied formatting (click again to cancel)'
              : 'Format Painter — copy font, size, style, alignment, spacing & cell color to apply elsewhere'
          }
        >
          <PaintRoller className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden lg:inline">{copiedFormat ? 'Painting…' : 'Format'}</span>
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-navy-800 mx-1" />

        {/* Formatting Controls */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('bold')
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Bold"
        >
          <Bold className="w-4 h-4" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('italic')
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Italic"
        >
          <Italic className="w-4 h-4" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('underline')
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Underline"
        >
          <UnderlineIcon className="w-4 h-4" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleStrike().run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('strike')
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Strikethrough"
        >
          <Strikethrough className="w-4 h-4" />
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-navy-800 mx-1" />

        {/* Headings */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('heading', { level: 1 })
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="H1"
        >
          <Heading1 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('heading', { level: 2 })
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="H2"
        >
          <Heading2 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('heading', { level: 3 })
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="H3"
        >
          <Heading3 className="w-4 h-4" />
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-navy-800 mx-1" />

        {/* Lists & Sub-numbering */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('bulletList')
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Bullet List"
        >
          <List className="w-4 h-4" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('orderedList')
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Numbered List (Level 1: 1, 2, 3)"
        >
          <ListOrdered className="w-4 h-4" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleIndent}
          className="p-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800 transition-colors cursor-pointer"
          title="Indent / Sub-number (Tab) — Indents text or turns number into sub-number (a., b., c.)"
        >
          <Indent className="w-4 h-4" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleOutdent}
          className="p-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800 transition-colors cursor-pointer"
          title="Outdent / Promote (Shift+Tab) — Outdents text or moves sub-number back to parent number"
        >
          <Outdent className="w-4 h-4" />
        </button>

        {/* Line Spacing & Paragraph Spacing Dropdown */}
        <div className="relative">
          <button
            ref={spacingBtnRef}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              recordSelection();
            }}
            onClick={() => {
              recordSelection();
              setShowSpacingMenu(!showSpacingMenu);
              setShowFontMenu(false);
              setShowFontSizeMenu(false);
              setShowCardsMenu(false);
            }}
            className={`px-2 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer touch-manipulation flex items-center gap-1 border ${
              showSpacingMenu || activeLineHeight !== 'default' || activeParagraphSpacing !== 'default'
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border-amber-400'
                : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800'
            }`}
            title="Line Spacing & Paragraph Spacing"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-amberBrand shrink-0" />
            <span className="hidden md:inline">Spacing</span>
            <ChevronDown className={`w-3 h-3 opacity-60 transition-transform ${showSpacingMenu ? 'rotate-180' : ''}`} />
          </button>

          <ToolbarPopover
            open={showSpacingMenu}
            anchorRef={spacingBtnRef}
            onClose={() => setShowSpacingMenu(false)}
            widthPx={320}
            maxHeightPx={420}
            className="p-3 space-y-3"
          >
                {/* Scope Switcher: Selected vs Entire Article */}
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-navy-800">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Apply To
                  </span>
                  <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-navy-950 border border-slate-200 dark:border-navy-800">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setSpacingScope('selection')}
                      className={`px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer transition-colors ${
                        spacingScope === 'selection'
                          ? 'bg-white dark:bg-navy-800 text-navy-900 dark:text-amberBrand shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Selection
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setSpacingScope('all')}
                      className={`px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer transition-colors ${
                        spacingScope === 'all'
                          ? 'bg-white dark:bg-navy-800 text-navy-900 dark:text-amberBrand shadow-2xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Entire Article
                    </button>
                  </div>
                </div>

                {/* Quick Presets */}
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 block">
                    Quick Presets
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {SPACING_PRESETS.map((preset) => {
                      const active =
                        activeLineHeight === preset.lh && activeParagraphSpacing === preset.ps;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applySpacingPreset(preset.lh, preset.ps)}
                          className={`p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 text-amber-900 dark:text-amber-200'
                              : 'bg-slate-50 dark:bg-navy-950 border-slate-200 dark:border-navy-800 hover:border-amberBrand/60 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <div className="font-bold text-[11px]">{preset.label}</div>
                          <div className="text-[9.5px] text-slate-500 dark:text-slate-400">
                            {preset.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Line Spacing (Line Height) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Line Spacing
                    </span>
                    <span className="text-[10px] font-mono font-bold text-amberBrand">
                      {activeLineHeight === 'default' ? '1.85 (Default)' : activeLineHeight}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {LINE_HEIGHT_OPTIONS.map((opt) => {
                      const active = activeLineHeight === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyLineHeight(opt.value)}
                          className={`px-2 py-1.5 rounded-lg border text-center transition-colors cursor-pointer ${
                            active
                              ? 'bg-navy-800 dark:bg-amberBrand text-white dark:text-navy-950 border-navy-800 dark:border-amberBrand font-bold'
                              : 'bg-white dark:bg-navy-950 border-slate-200 dark:border-navy-800 hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <div className="font-mono font-bold text-[11px]">{opt.label}</div>
                          <div className="text-[9px] opacity-75">{opt.tag}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Paragraph Spacing (Margin Bottom) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Paragraph Spacing
                    </span>
                    <span className="text-[10px] font-mono font-bold text-amberBrand">
                      {activeParagraphSpacing === 'default'
                        ? '24px (Default)'
                        : `${Number(activeParagraphSpacing) * 16}px`}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {PARAGRAPH_SPACING_OPTIONS.map((opt) => {
                      const active = activeParagraphSpacing === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyParagraphSpacing(opt.value)}
                          className={`px-2 py-1.5 rounded-lg border text-center transition-colors cursor-pointer ${
                            active
                              ? 'bg-navy-800 dark:bg-amberBrand text-white dark:text-navy-950 border-navy-800 dark:border-amberBrand font-bold'
                              : 'bg-white dark:bg-navy-950 border-slate-200 dark:border-navy-800 hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <div className="font-mono font-bold text-[11px]">{opt.label}</div>
                          <div className="text-[9px] opacity-75">{opt.tag}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* One-click Apply to Entire Article shortcut when in Selection mode */}
                {spacingScope === 'selection' && (
                  <div className="pt-2 border-t border-slate-100 dark:border-navy-800 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        applySpacingChanges(
                          {
                            lineHeight: activeLineHeight === 'default' ? null : activeLineHeight,
                            paragraphSpacing:
                              activeParagraphSpacing === 'default' ? null : activeParagraphSpacing,
                          },
                          'all'
                        );
                        setShowSpacingMenu(false);
                      }}
                      className="w-full py-1.5 px-2.5 rounded-lg bg-slate-100 dark:bg-navy-800 hover:bg-amberBrand/20 text-navy-800 dark:text-amberBrand font-bold text-[10.5px] transition-colors cursor-pointer text-center"
                    >
                      Apply Current Spacing to Entire Article
                    </button>
                  </div>
                )}
          </ToolbarPopover>
        </div>

        <div className="w-px h-5 bg-slate-200 dark:bg-navy-800 mx-1" />

        {/* Editorial Quotes & Cards */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('blockquote')
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Editorial Pull Quote (Amber Card)"
        >
          <Quote className="w-4 h-4" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            editor
              .chain()
              .focus()
              .insertContent(
                '<div class="callout callout-tip"><p><strong>Pro Tip:</strong> Enter your actionable recommendation or key advice here...</p></div><p></p>'
              )
              .run();
          }}
          className="p-2 rounded-lg text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors cursor-pointer"
          title="Quick Insert: Green Pro Tip Card"
        >
          <Lightbulb className="w-4 h-4" />
        </button>

        {/* Cards & Callouts Dropdown Menu */}
        <div className="relative">
          <button
            ref={cardsBtnRef}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              recordSelection();
            }}
            onClick={() => {
              recordSelection();
              setShowCardsMenu(!showCardsMenu);
              setShowFontMenu(false);
              setShowFontSizeMenu(false);
              setShowSpacingMenu(false);
            }}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer touch-manipulation flex items-center gap-1.5 border ${
              showCardsMenu
                ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300 border-amber-400'
                : 'bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800'
            }`}
            title="Insert Editorial Cards & Callouts"
          >
            <Sparkles className="w-3.5 h-3.5 text-amberBrand shrink-0" />
            <span>Cards</span>
            <ChevronDown className={`w-3 h-3 opacity-60 transition-transform ${showCardsMenu ? 'rotate-180' : ''}`} />
          </button>

          <ToolbarPopover
            open={showCardsMenu}
            anchorRef={cardsBtnRef}
            onClose={() => setShowCardsMenu(false)}
            widthPx={296}
            maxHeightPx={360}
            className="p-2 flex flex-col gap-1.5"
          >
                <div className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 border-b border-slate-100 dark:border-navy-800">
                  Editorial Cards
                </div>

                <button
                  type="button"
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .insertContent(
                        '<div class="callout callout-tip"><p><strong>Pro Tip:</strong> Ensure you purchase a <em>Super Top-Up</em>, NOT a regular <em>Top-Up</em>. A regular top-up evaluates each hospitalization individually against the deductible, whereas a Super Top-Up aggregates all hospitalizations across the entire policy year.</p></div><p></p>'
                      )
                      .run();
                    setShowCardsMenu(false);
                  }}
                  className="w-full text-left p-2 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/40 flex items-start gap-2.5 transition-colors cursor-pointer group"
                >
                  <span className="w-3 h-3 rounded-full bg-emerald-500 mt-0.5 shrink-0" />
                  <div>
                    <div className="font-bold text-emerald-800 dark:text-emerald-300 group-hover:text-emerald-700">💡 Pro Tip Card (Green)</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Mint green box with emerald accent bar</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .insertContent(
                        '<blockquote>"A medical emergency should only test your emotional resilience, never your financial solvency."</blockquote><p></p>'
                      )
                      .run();
                    setShowCardsMenu(false);
                  }}
                  className="w-full text-left p-2 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/40 flex items-start gap-2.5 transition-colors cursor-pointer group"
                >
                  <span className="w-3 h-3 rounded-full bg-amber-500 mt-0.5 shrink-0" />
                  <div>
                    <div className="font-bold text-amber-800 dark:text-amber-300 group-hover:text-amber-700">💬 Editorial Quote (Amber)</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Serif italic quote with warm amber bar</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .insertContent(
                        '<div class="callout callout-key"><p><strong>Key Insight:</strong> Before finalizing any major financial or career decision, draft a one-page document listing three direct consequences and three indirect cascading feedback loops.</p></div><p></p>'
                      )
                      .run();
                    setShowCardsMenu(false);
                  }}
                  className="w-full text-left p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-navy-800 flex items-start gap-2.5 transition-colors cursor-pointer group"
                >
                  <span className="w-3 h-3 rounded-full bg-navy-800 dark:bg-amberBrand mt-0.5 shrink-0" />
                  <div>
                    <div className="font-bold text-navy-900 dark:text-white group-hover:text-navy-700">🔑 Key Insight Card (Navy)</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Deep navy/gold insight framework</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .insertContent(
                        '<div class="callout callout-warning"><p><strong>Warning:</strong> Whenever lending rates rise, instruct your lending institution to increase your monthly EMI amount rather than extending your loan tenure.</p></div><p></p>'
                      )
                      .run();
                    setShowCardsMenu(false);
                  }}
                  className="w-full text-left p-2 rounded-lg hover:bg-orange-50 dark:hover:bg-orange-950/40 flex items-start gap-2.5 transition-colors cursor-pointer group"
                >
                  <span className="w-3 h-3 rounded-full bg-orange-500 mt-0.5 shrink-0" />
                  <div>
                    <div className="font-bold text-orange-800 dark:text-orange-300 group-hover:text-orange-700">⚠️ Warning Box (Amber/Orange)</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Cautionary callout for borrower and consumer risks</div>
                  </div>
                </button>
          </ToolbarPopover>
        </div>

        <button
          type="button"
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('codeBlock')
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Code Block"
        >
          <Code className="w-4 h-4" />
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-navy-800 mx-1" />

        {/* Links & Media */}
        <button
          type="button"
          onClick={setLink}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('link')
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Insert Link"
        >
          <LinkIcon className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setShowImageModal(true)}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('image')
              ? 'bg-indigo-600 text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Insert or Manage Image"
        >
          <ImageIcon className="w-4 h-4" />
        </button>

        {/* Contextual Image Move & Resize Strip in Toolbar when image is selected */}
        {editor.isActive('image') && (
          <div className="flex items-center gap-1 bg-indigo-50 dark:bg-navy-900 border border-indigo-200 dark:border-indigo-800/80 rounded-xl px-2 py-1 animate-fade-in shadow-xs">
            <span className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider mr-0.5">
              Image:
            </span>

            {/* Alignments */}
            <button
              type="button"
              onClick={() => editor.chain().focus().updateAttributes('image', { alignment: 'left' }).run()}
              className={`p-1 rounded-md text-xs transition-colors cursor-pointer ${
                editor.getAttributes('image').alignment === 'left'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-navy-800'
              }`}
              title="Align Left"
            >
              <AlignLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().updateAttributes('image', { alignment: 'center' }).run()}
              className={`p-1 rounded-md text-xs transition-colors cursor-pointer ${
                editor.getAttributes('image').alignment === 'center'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-navy-800'
              }`}
              title="Align Center"
            >
              <AlignCenter className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().updateAttributes('image', { alignment: 'right' }).run()}
              className={`p-1 rounded-md text-xs transition-colors cursor-pointer ${
                editor.getAttributes('image').alignment === 'right'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-navy-800'
              }`}
              title="Align Right"
            >
              <AlignRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().updateAttributes('image', { alignment: 'float-left' }).run()}
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer ${
                editor.getAttributes('image').alignment === 'float-left'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-navy-800'
              }`}
              title="Wrap Left (Float Left - text wraps on right)"
            >
              <WrapText className="w-3 h-3" />
              <span>Wrap L</span>
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().updateAttributes('image', { alignment: 'float-right' }).run()}
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-0.5 transition-colors cursor-pointer ${
                editor.getAttributes('image').alignment === 'float-right'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-navy-800'
              }`}
              title="Wrap Right (Float Right - text wraps on left)"
            >
              <WrapText className="w-3 h-3 scale-x-[-1]" />
              <span>Wrap R</span>
            </button>

            <div className="w-px h-3.5 bg-indigo-200 dark:bg-navy-700 mx-0.5" />

            {/* Presets */}
            {(['25%', '50%', '75%', '100%'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => editor.chain().focus().updateAttributes('image', { width: sz }).run()}
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                  editor.getAttributes('image').width === sz
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-white dark:hover:bg-navy-800'
                }`}
                title={`Set width to ${sz}`}
              >
                {sz}
              </button>
            ))}

            <div className="w-px h-3.5 bg-indigo-200 dark:bg-navy-700 mx-0.5" />

            {/* Delete */}
            <button
              type="button"
              onClick={() => editor.chain().focus().deleteSelection().run()}
              className="p-1 rounded-md text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors cursor-pointer"
              title="Delete Selected Image"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => editor.chain().focus().setHorizontalRule().run()}
          className="p-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800 transition-colors cursor-pointer"
          title="Insert Horizontal Line"
        >
          <Minus className="w-4 h-4" />
        </button>

        {/* Table Button */}
        <button
          type="button"
          onClick={() => setShowTableModal(true)}
          className={`p-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            editor.isActive('table')
              ? 'bg-navy-800 text-white dark:bg-amberBrand dark:text-navy-950 font-bold'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800'
          }`}
          title="Insert Table (Rows, Columns, Resizing)"
        >
          <TableIcon className="w-4 h-4" />
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-navy-800 mx-1" />

        {/* Alignment */}
        <button
          type="button"
          onClick={() => editor.chain().focus().setTextAlign('left').run()}
          className="p-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800 transition-colors cursor-pointer"
          title="Align Left"
        >
          <AlignLeft className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => editor.chain().focus().setTextAlign('center').run()}
          className="p-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800 transition-colors cursor-pointer"
          title="Align Center"
        >
          <AlignCenter className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => editor.chain().focus().setTextAlign('right').run()}
          className="p-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800 transition-colors cursor-pointer"
          title="Align Right"
        >
          <AlignRight className="w-4 h-4" />
        </button>

        <div className="w-px h-5 bg-slate-200 dark:bg-navy-800 mx-1" />

        {/* Undo/Redo */}
        <button
          type="button"
          onClick={() => editor.chain().focus().undo().run()}
          className="p-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800 transition-colors cursor-pointer"
          title="Undo"
        >
          <Undo className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => editor.chain().focus().redo().run()}
          className="p-2 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-navy-800 transition-colors cursor-pointer"
          title="Redo"
        >
          <Redo className="w-4 h-4" />
        </button>
      </div>

      {/* Dynamic Table Control Bar (active whenever cursor is inside any table) */}
      {editor.isActive('table') && (
        <div className="bg-slate-50/95 dark:bg-navy-950/95 border-b border-slate-200 dark:border-navy-800 px-2.5 py-2 flex flex-col gap-1.5 text-xs text-navy-800 dark:text-offwhite shadow-xs z-20">
          {/* Row 1: Selection & Row/Column Structure */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap sm:overflow-visible">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-amberBrand uppercase tracking-wider pr-1.5 border-r border-slate-200 dark:border-navy-800 shrink-0">
              <TableIcon className="w-3.5 h-3.5" />
              <span>Table</span>
              {tableSelectionSummary?.isMulti && (
                <span className="px-1.5 py-0.5 rounded-md bg-amberBrand text-navy-950 text-[10px] font-extrabold normal-case">
                  {tableSelectionSummary.rows}R &times; {tableSelectionSummary.cols}C
                </span>
              )}
            </div>

            {/* Multi-Row / Multi-Column Selection */}
            <div className="flex items-center gap-0.5 bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-800 rounded-lg p-0.5 shadow-2xs shrink-0">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setMultiSelectTableMode((v) => !v)}
                title="Drag mouse normally to select text. Click Multi-Select (or use Shift+Click / Alt+Drag) to select multiple cells"
                className={`px-2 py-1 rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                  multiSelectTableMode
                    ? 'bg-amberBrand text-navy-950 shadow-xs'
                    : 'hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <SquareDashed className="w-3 h-3" />
                <span>{multiSelectTableMode ? 'Tap 2nd Cell…' : 'Multi-Select'}</span>
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectTableCellsRange('row')}
                title="Select entire row"
                className="px-1.5 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 flex items-center gap-0.5 cursor-pointer"
              >
                <Rows3 className="w-3 h-3 text-amberBrand" />
                <span>Row</span>
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectTableCellsRange('extendRow')}
                title="Add next row to selection"
                className="px-1.5 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 text-emerald-700 dark:text-emerald-400 cursor-pointer"
              >
                +Row
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectTableCellsRange('col')}
                title="Select entire column"
                className="px-1.5 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 flex items-center gap-0.5 cursor-pointer"
              >
                <Columns3 className="w-3 h-3 text-blue-600" />
                <span>Col</span>
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectTableCellsRange('extendCol')}
                title="Add next column to selection"
                className="px-1.5 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 text-blue-600 dark:text-blue-400 cursor-pointer"
              >
                +Col
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectTableCellsRange('all')}
                title="Select entire table"
                className="px-1.5 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer"
              >
                All
              </button>
              {tableSelectionSummary?.isMulti && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectTableCellsRange('clear')}
                  title="Clear multi-cell selection"
                  className="px-1.5 py-1 rounded text-[11px] font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Row Add/Delete */}
            <div className="flex items-center gap-0.5 bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-800 rounded-lg p-0.5 shadow-2xs shrink-0">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().addRowBefore().run()}
                title="Insert Row Above"
                className="px-1.5 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-3 h-3 text-emerald-600" />
                <span>Row ↑</span>
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().addRowAfter().run()}
                title="Insert Row Below"
                className="px-1.5 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-3 h-3 text-emerald-600" />
                <span>Row ↓</span>
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().deleteRow().run()}
                title="Delete Selected Row(s)"
                className="px-1.5 py-1 rounded text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
              >
                -Row
              </button>
            </div>

            {/* Column Add/Delete */}
            <div className="flex items-center gap-0.5 bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-800 rounded-lg p-0.5 shadow-2xs shrink-0">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().addColumnBefore().run()}
                title="Insert Column Left"
                className="px-1.5 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-3 h-3 text-blue-600" />
                <span>Col ←</span>
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().addColumnAfter().run()}
                title="Insert Column Right"
                className="px-1.5 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-3 h-3 text-blue-600" />
                <span>Col →</span>
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().deleteColumn().run()}
                title="Delete Selected Column(s)"
                className="px-1.5 py-1 rounded text-[11px] font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
              >
                -Col
              </button>
            </div>
          </div>

          {/* Row 2: Cell Formatting, Sizing, Borders, Merge & Reset */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap sm:overflow-visible">
            {/* Format Selected Cells */}
            <div className="flex items-center gap-0.5 bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-800 rounded-lg p-0.5 shadow-2xs shrink-0">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleBold().run()}
                title="Bold text in selected cell(s)"
                className={`p-1 rounded hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer ${
                  editor.isActive('bold') ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300' : ''
                }`}
              >
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().setTextAlign('left').run()}
                title="Align Left"
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer"
              >
                <AlignLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().setTextAlign('center').run()}
                title="Align Center"
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer"
              >
                <AlignCenter className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().setTextAlign('right').run()}
                title="Align Right"
                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer"
              >
                <AlignRight className="w-3.5 h-3.5" />
              </button>

              <div className="relative">
                <button
                  ref={cellBgBtnRef}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    recordSelection();
                  }}
                  onClick={() => {
                    recordSelection();
                    setShowCellBgMenu((p) => !p);
                    setShowRowHeightMenu(false);
                    setShowColWidthMenu(false);
                    setShowBordersMenu(false);
                  }}
                  title="Fill background color for selected cells"
                  className="px-2 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 flex items-center gap-1 border-l border-slate-200 dark:border-navy-800 cursor-pointer touch-manipulation"
                >
                  <PaintBucket className="w-3 h-3 text-amberBrand" />
                  <span>Fill</span>
                </button>
                <ToolbarPopover
                  open={showCellBgMenu}
                  anchorRef={cellBgBtnRef}
                  onClose={() => setShowCellBgMenu(false)}
                  widthPx={216}
                  maxHeightPx={260}
                  className="p-2.5 space-y-2"
                >
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Fill Selected Cells
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[
                          { label: 'None', color: null, swatch: 'bg-white dark:bg-navy-950 border-slate-300 dark:border-slate-700' },
                          { label: 'Slate', color: 'rgba(64, 91, 120, 0.14)', swatch: 'bg-slate-200 dark:bg-slate-700 border-slate-300' },
                          { label: 'Amber', color: 'rgba(217, 119, 6, 0.16)', swatch: 'bg-amber-200 dark:bg-amber-800 border-amber-300' },
                          { label: 'Green', color: 'rgba(16, 185, 129, 0.15)', swatch: 'bg-emerald-200 dark:bg-emerald-800 border-emerald-300' },
                          { label: 'Blue', color: 'rgba(59, 130, 246, 0.15)', swatch: 'bg-blue-200 dark:bg-blue-800 border-blue-300' },
                          { label: 'Rose', color: 'rgba(244, 63, 94, 0.14)', swatch: 'bg-rose-200 dark:bg-rose-800 border-rose-300' },
                        ].map((opt) => (
                          <button
                            key={opt.label}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => applyCellBackground(opt.color)}
                            className="flex flex-col items-center gap-1 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer"
                          >
                            <span className={`w-5 h-5 rounded-md border ${opt.swatch}`} />
                            <span className="text-[10px] font-semibold">{opt.label}</span>
                          </button>
                        ))}
                      </div>
                </ToolbarPopover>
              </div>
            </div>

            {/* Sizing Controls (Row Height & Col Width Popovers) */}
            <div className="flex items-center gap-0.5 bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-800 rounded-lg p-0.5 shadow-2xs shrink-0">
              {/* Row Height Popover */}
              <div className="relative">
                <button
                  ref={rowHeightBtnRef}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    recordSelection();
                  }}
                  onClick={() => {
                    recordSelection();
                    syncRowHeightInputFromSelection();
                    setShowRowHeightMenu((p) => !p);
                    setShowColWidthMenu(false);
                    setShowCellBgMenu(false);
                    setShowBordersMenu(false);
                  }}
                  title="Adjust Row Height via slider, px input, or dragging row borders"
                  className="px-2 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 flex items-center gap-1 cursor-pointer touch-manipulation"
                >
                  <ArrowUpDown className="w-3 h-3 text-amberBrand" />
                  <span>Height</span>
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </button>
                <ToolbarPopover
                  open={showRowHeightMenu}
                  anchorRef={rowHeightBtnRef}
                  onClose={() => setShowRowHeightMenu(false)}
                  widthPx={264}
                  maxHeightPx={380}
                  className="p-2.5 space-y-2"
                >
                      <div className="flex items-center justify-between pb-1.5 border-b border-slate-100 dark:border-navy-800">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Row Height (px)
                        </span>
                        <span className="text-[10px] text-amberBrand font-semibold">Slide, Type or Drag</span>
                      </div>

                      <div className="space-y-2">
                        <input
                          type="range"
                          min="24"
                          max="220"
                          step="2"
                          value={Math.max(24, Math.min(220, parseInt(customRowHeightInput, 10) || 44))}
                          onChange={(e) => {
                            const val = parseInt(e.target.value, 10);
                            setCustomRowHeightInput(String(val));
                            applyRowHeight(val, applyRowToAll);
                          }}
                          className="w-full accent-amber-500 cursor-pointer"
                        />
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              const next = Math.max(24, (parseInt(customRowHeightInput, 10) || 44) - 5);
                              setCustomRowHeightInput(String(next));
                              applyRowHeight(next, applyRowToAll);
                            }}
                            className="px-2 py-1 bg-slate-100 dark:bg-navy-800 hover:bg-slate-200 dark:hover:bg-navy-700 rounded font-bold text-xs cursor-pointer"
                          >
                            -5
                          </button>
                          <div className="relative flex-1">
                            <input
                              type="number"
                              value={customRowHeightInput}
                              onChange={(e) => setCustomRowHeightInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  const num = parseInt(customRowHeightInput, 10);
                                  if (!isNaN(num)) applyRowHeight(num, applyRowToAll);
                                }
                              }}
                              className="w-full px-2 py-1 text-xs text-center border border-slate-200 dark:border-navy-700 rounded bg-slate-50 dark:bg-navy-950 font-bold"
                              min="24"
                              max="400"
                            />
                            <span className="absolute right-1.5 top-1 text-[10px] text-slate-400 pointer-events-none">px</span>
                          </div>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              const next = Math.min(400, (parseInt(customRowHeightInput, 10) || 44) + 5);
                              setCustomRowHeightInput(String(next));
                              applyRowHeight(next, applyRowToAll);
                            }}
                            className="px-2 py-1 bg-slate-100 dark:bg-navy-800 hover:bg-slate-200 dark:hover:bg-navy-700 rounded font-bold text-xs cursor-pointer"
                          >
                            +5
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              const num = parseInt(customRowHeightInput, 10);
                              if (!isNaN(num) && num >= 20) {
                                applyRowHeight(num, applyRowToAll);
                              }
                            }}
                            className="px-2.5 py-1 bg-amberBrand hover:bg-amber-600 text-navy-950 font-bold text-[11px] rounded shadow-xs cursor-pointer"
                          >
                            Set
                          </button>
                        </div>

                        <label className="flex items-center gap-1.5 text-[10.5px] text-slate-600 dark:text-slate-400 cursor-pointer pt-0.5">
                          <input
                            type="checkbox"
                            checked={applyRowToAll}
                            onChange={(e) => setApplyRowToAll(e.target.checked)}
                            className="rounded text-amberBrand"
                          />
                          <span>Apply to all rows in table</span>
                        </label>
                      </div>

                      <div className="pt-1.5 border-t border-slate-100 dark:border-navy-800 space-y-0.5">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setCustomRowHeightInput('44');
                            applyRowHeight(0, applyRowToAll);
                          }}
                          className="w-full text-left px-2 py-1 rounded hover:bg-amber-50 dark:hover:bg-navy-800 cursor-pointer flex justify-between items-center text-xs"
                        >
                          <span>Auto (Fit Text)</span>
                          <span className="text-[10px] text-slate-400 font-mono">auto</span>
                        </button>
                        {[
                          { label: 'Compact', px: 28 },
                          { label: 'Standard', px: 44 },
                          { label: 'Spacious', px: 64 },
                          { label: 'Tall', px: 90 },
                        ].map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setCustomRowHeightInput(String(item.px));
                              applyRowHeight(item.px, applyRowToAll);
                            }}
                            className="w-full text-left px-2 py-1 rounded hover:bg-amber-50 dark:hover:bg-navy-800 cursor-pointer flex justify-between items-center text-xs"
                          >
                            <span>{item.label}</span>
                            <span className="text-[10px] text-slate-400 font-mono">{item.px}px</span>
                          </button>
                        ))}
                      </div>
                </ToolbarPopover>
              </div>

              {/* Column Width Popover */}
              <div className="relative">
                <button
                  ref={colWidthBtnRef}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    recordSelection();
                  }}
                  onClick={() => {
                    recordSelection();
                    syncColWidthInputFromSelection();
                    setShowColWidthMenu((p) => !p);
                    setShowRowHeightMenu(false);
                    setShowCellBgMenu(false);
                    setShowBordersMenu(false);
                  }}
                  title="Adjust Column Width via slider, px input, or dragging column dividers"
                  className="px-2 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 flex items-center gap-1 border-l border-slate-200 dark:border-navy-800 cursor-pointer touch-manipulation"
                >
                  <ArrowLeftRight className="w-3 h-3 text-blue-600" />
                  <span>Width</span>
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </button>
                <ToolbarPopover
                  open={showColWidthMenu}
                  anchorRef={colWidthBtnRef}
                  onClose={() => setShowColWidthMenu(false)}
                  widthPx={264}
                  maxHeightPx={380}
                  className="p-2.5 space-y-2"
                >
                      <div className="flex items-center justify-between pb-1.5 border-b border-slate-100 dark:border-navy-800">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Column Width (px)
                        </span>
                        <span className="text-[10px] text-blue-500 font-semibold">Slide, Type or Drag</span>
                      </div>

                      <div className="space-y-2">
                        <input
                          type="range"
                          min="50"
                          max="520"
                          step="5"
                          value={Math.max(50, Math.min(520, parseInt(customColWidthInput, 10) || 180))}
                          onChange={(e) => {
                            const val = parseInt(e.target.value, 10);
                            setCustomColWidthInput(String(val));
                            applyColWidth(val);
                          }}
                          className="w-full accent-blue-600 cursor-pointer"
                        />
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              const next = Math.max(45, (parseInt(customColWidthInput, 10) || 160) - 10);
                              setCustomColWidthInput(String(next));
                              applyColWidth(next);
                            }}
                            className="px-2 py-1 bg-slate-100 dark:bg-navy-800 hover:bg-slate-200 dark:hover:bg-navy-700 rounded font-bold text-xs cursor-pointer"
                          >
                            -10
                          </button>
                          <div className="relative flex-1">
                            <input
                              type="number"
                              value={customColWidthInput}
                              onChange={(e) => setCustomColWidthInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  const num = parseInt(customColWidthInput, 10);
                                  if (!isNaN(num)) applyColWidth(num);
                                }
                              }}
                              className="w-full px-2 py-1 text-xs text-center border border-slate-200 dark:border-navy-700 rounded bg-slate-50 dark:bg-navy-950 font-bold"
                              min="45"
                              max="800"
                            />
                            <span className="absolute right-1.5 top-1 text-[10px] text-slate-400 pointer-events-none">px</span>
                          </div>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              const next = Math.min(800, (parseInt(customColWidthInput, 10) || 160) + 10);
                              setCustomColWidthInput(String(next));
                              applyColWidth(next);
                            }}
                            className="px-2 py-1 bg-slate-100 dark:bg-navy-800 hover:bg-slate-200 dark:hover:bg-navy-700 rounded font-bold text-xs cursor-pointer"
                          >
                            +10
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              const num = parseInt(customColWidthInput, 10);
                              if (!isNaN(num) && num >= 45) {
                                applyColWidth(num);
                              }
                            }}
                            className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] rounded shadow-xs cursor-pointer"
                          >
                            Set
                          </button>
                        </div>
                      </div>

                      <div className="pt-1.5 border-t border-slate-100 dark:border-navy-800 space-y-0.5">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setCustomColWidthInput('auto');
                            applyColWidth(0);
                          }}
                          className="w-full text-left px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer flex justify-between items-center text-xs"
                        >
                          <span>Auto (Equal Fit)</span>
                          <span className="text-[10px] text-slate-400 font-mono">100%</span>
                        </button>
                        {[
                          { label: 'Narrow', px: 110 },
                          { label: 'Medium', px: 180 },
                          { label: 'Wide', px: 280 },
                          { label: 'Extra Wide', px: 360 },
                        ].map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setCustomColWidthInput(String(item.px));
                              applyColWidth(item.px);
                            }}
                            className="w-full text-left px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer flex justify-between items-center text-xs"
                          >
                            <span>{item.label}</span>
                            <span className="text-[10px] text-slate-400 font-mono">{item.px}px</span>
                          </button>
                        ))}
                      </div>
                </ToolbarPopover>
              </div>
            </div>

            {/* Borders / Structure / Reset / Delete */}
            <div className="flex items-center gap-0.5 bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-800 rounded-lg p-0.5 shadow-2xs shrink-0">
              <div className="relative">
                <button
                  ref={bordersBtnRef}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    recordSelection();
                  }}
                  onClick={() => {
                    recordSelection();
                    setShowBordersMenu((p) => !p);
                    setShowRowHeightMenu(false);
                    setShowColWidthMenu(false);
                    setShowCellBgMenu(false);
                  }}
                  title="Add or remove table border lines (Grid, Horizontal, Outer, None)"
                  className="px-2 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 flex items-center gap-1 cursor-pointer touch-manipulation"
                >
                  <Grid2x2 className="w-3 h-3 text-indigo-500" />
                  <span>Lines</span>
                  <ChevronDown className="w-3 h-3 opacity-60" />
                </button>
                <ToolbarPopover
                  open={showBordersMenu}
                  anchorRef={bordersBtnRef}
                  onClose={() => setShowBordersMenu(false)}
                  widthPx={220}
                  maxHeightPx={280}
                  className="p-2 space-y-1"
                >
                      <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 dark:border-navy-800">
                        Table Border Lines
                      </div>
                      {[
                        { id: 'all', label: 'All Lines (Grid)', desc: 'Full row & column gridlines' },
                        { id: 'horizontal', label: 'Horizontal Lines Only', desc: 'Clean row dividers, no verticals' },
                        { id: 'outer', label: 'Outer Border Only', desc: 'Frame only, no inner lines' },
                        { id: 'none', label: 'No Lines (Borderless)', desc: 'Remove all border lines' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyTableBorders(opt.id as 'all' | 'horizontal' | 'outer' | 'none')}
                          className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer"
                        >
                          <div className="font-semibold text-slate-800 dark:text-slate-100">{opt.label}</div>
                          <div className="text-[10px] text-slate-400">{opt.desc}</div>
                        </button>
                      ))}
                </ToolbarPopover>
              </div>

              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleHeaderRow().run()}
                title="Toggle First Row as Header"
                className="px-2 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer border-l border-slate-200 dark:border-navy-800"
              >
                Header Row
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleHeaderColumn().run()}
                title="Toggle First Column as Header"
                className="px-2 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer"
              >
                Header Col
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().mergeOrSplit().run()}
                title="Merge or Split Selected Cells"
                className="px-2 py-1 rounded text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-navy-800 cursor-pointer"
              >
                Merge
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  recordSelection();
                }}
                onClick={resetTableFormatting}
                title="Clean messy pasted styles & reset table to uniform rows, widths, and gridlines"
                className="px-2 py-1 rounded text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 cursor-pointer border-l border-slate-200 dark:border-navy-800"
              >
                Reset
              </button>
            </div>

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().deleteTable().run()}
              title="Delete Entire Table"
              className="ml-auto px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900 text-[11px] font-bold hover:bg-rose-100 cursor-pointer flex items-center gap-1 shrink-0"
            >
              <Trash2 className="w-3 h-3" />
              <span>Delete</span>
            </button>
          </div>
        </div>
      )}

      {copiedFormat && (
        <div className="bg-amber-100 dark:bg-amber-950/70 border-b border-amber-300 dark:border-amber-800 px-3 py-1.5 flex items-center justify-between text-xs text-amber-950 dark:text-amber-200">
          <div className="flex items-center gap-1.5 font-semibold">
            <PaintRoller className="w-3.5 h-3.5 text-amberBrand shrink-0" />
            <span>Format Painter active — tap or select any text or table cells to apply formatting</span>
          </div>
          <button
            type="button"
            onClick={() => setCopiedFormat(null)}
            className="px-2 py-0.5 rounded bg-white/80 dark:bg-navy-900 border border-amber-300 dark:border-amber-700 text-[11px] font-bold hover:bg-white cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Editor Content Box - ONLY THIS PART SCROLLS DOWN */}
      <div className={`flex-1 overflow-y-auto bg-white dark:bg-navy-900 text-slate-900 dark:text-slate-200 prose dark:prose-invert max-w-none focus:outline-none scrollbar-thin ${copiedFormat ? 'cursor-copy' : ''}`}>
        <EditorContent editor={editor} className="min-h-full" />
      </div>

      {/* Live Drag Resize Size Indicator Pill */}
      {resizeBadge && (
        <div
          className="fixed z-[100] pointer-events-none px-2 py-0.5 rounded-md bg-navy-950 text-amber-300 border border-amber-400/50 text-[11px] font-bold shadow-lg font-mono"
          style={{ left: resizeBadge.x, top: resizeBadge.y }}
        >
          {resizeBadge.label}
        </div>
      )}

      {/* Image Insert Modal */}
      {showImageModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 dark:bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-md w-full space-y-4 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Insert Image</h3>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Upload Image File
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileUpload}
                  className="w-full text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 p-2 rounded-xl border border-slate-200 dark:border-slate-800 file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-600 file:text-white cursor-pointer"
                />
                {uploading && <p className="text-xs text-indigo-600 dark:text-indigo-400 mt-1">Uploading image...</p>}
              </div>

              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800"></div>
                <span className="flex-shrink mx-2 text-xs text-slate-400 dark:text-slate-500">OR</span>
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800"></div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Image URL
                </label>
                <input
                  type="text"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="https://example.com/image.jpg"
                  className="w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowImageModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={addImageUrl}
                disabled={!imageUrl}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer transition-colors shadow-xs"
              >
                Insert URL
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Table Insertion Modal */}
      {showTableModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-navy-950/70 backdrop-blur-sm animate-fade-in">
          <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 rounded-2xl p-6 max-w-md w-full space-y-4 shadow-2xl">
            <div className="flex items-center gap-2 border-b border-slate-100 dark:border-navy-800 pb-3">
              <div className="w-9 h-9 rounded-xl bg-amberBrand/15 text-amberBrand flex items-center justify-center shrink-0">
                <TableIcon className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-serif text-base font-bold text-navy-800 dark:text-offwhite">
                  Insert Table
                </h3>
                <p className="text-[11px] text-charcoal-500 dark:text-slate-400">
                  Configure rows, columns &amp; layout. You can freely resize columns and row heights after inserting!
                </p>
              </div>
            </div>

            {/* Quick Template Presets */}
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slateBrand dark:text-slate-400 mb-1.5">
                Quick Size Presets
              </label>
              <div className="grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => insertTable(2, 2, true)}
                  className="p-2 rounded-xl border border-slate-200 dark:border-navy-800 hover:border-amberBrand bg-slate-50 dark:bg-navy-950 text-xs font-semibold text-center hover:bg-amber-50 dark:hover:bg-navy-800 transition-colors cursor-pointer"
                >
                  <Grid3X3 className="w-4 h-4 mx-auto mb-1 text-slate-400" />
                  <span>2 × 2</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertTable(3, 3, true)}
                  className="p-2 rounded-xl border border-slate-200 dark:border-navy-800 hover:border-amberBrand bg-slate-50 dark:bg-navy-950 text-xs font-semibold text-center hover:bg-amber-50 dark:hover:bg-navy-800 transition-colors cursor-pointer"
                >
                  <Grid3X3 className="w-4 h-4 mx-auto mb-1 text-amberBrand" />
                  <span>3 × 3</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertTable(4, 3, true)}
                  className="p-2 rounded-xl border border-slate-200 dark:border-navy-800 hover:border-amberBrand bg-slate-50 dark:bg-navy-950 text-xs font-semibold text-center hover:bg-amber-50 dark:hover:bg-navy-800 transition-colors cursor-pointer"
                >
                  <Grid3X3 className="w-4 h-4 mx-auto mb-1 text-slate-400" />
                  <span>4 × 3</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertTable(5, 4, true)}
                  className="p-2 rounded-xl border border-slate-200 dark:border-navy-800 hover:border-amberBrand bg-slate-50 dark:bg-navy-950 text-xs font-semibold text-center hover:bg-amber-50 dark:hover:bg-navy-800 transition-colors cursor-pointer"
                >
                  <Grid3X3 className="w-4 h-4 mx-auto mb-1 text-slate-400" />
                  <span>5 × 4</span>
                </button>
              </div>
            </div>

            {/* Custom Dimensions */}
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs font-bold text-slateBrand dark:text-slate-300 mb-1">
                  Number of Rows
                </label>
                <input
                  type="number"
                  min="1"
                  max="50"
                  value={tableRows}
                  onChange={(e) => setTableRows(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs font-bold text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slateBrand dark:text-slate-300 mb-1">
                  Number of Columns
                </label>
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={tableCols}
                  onChange={(e) => setTableCols(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs font-bold text-navy-800 dark:text-offwhite focus:outline-none focus:border-amberBrand"
                />
              </div>
            </div>

            {/* Options */}
            <div className="pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-xs">
                <input
                  type="checkbox"
                  checked={tableHeader}
                  onChange={(e) => setTableHeader(e.target.checked)}
                  className="rounded border-navy-700 text-amberBrand"
                />
                <span className="font-semibold text-navy-800 dark:text-offwhite">
                  Include Top Header Row (styled with contrast background)
                </span>
              </label>
            </div>

            <div className="p-3 rounded-xl bg-amberBrand/5 border border-amberBrand/20 text-[11px] text-charcoal-600 dark:text-slate-300 space-y-1">
              <div className="font-bold text-amberBrand flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Editing &amp; Resizing Controls:</span>
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                <li><strong>Width:</strong> Hover over column borders and drag to resize column widths interactively.</li>
                <li><strong>Height:</strong> Click inside any cell to use the &ldquo;Row Height&rdquo; menu (Compact, Standard, Spacious, or custom px).</li>
                <li><strong>Rows &amp; Columns:</strong> Add or remove rows/columns above, below, left, or right anytime.</li>
              </ul>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-navy-800">
              <button
                type="button"
                onClick={() => setShowTableModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-navy-700 cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => insertTable()}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-amberBrand text-navy-950 hover:bg-amber-400 cursor-pointer transition-colors shadow-xs"
              >
                Insert Table
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
