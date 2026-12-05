import type { Key } from "./i18n";
export type Role = "doctor" | "pharmacist" | "researcher";
export type RoleConfig = {
  label: [string, string];
  hint: [string, string];
  // Entity kinds drawn on the map; the rest stay in the connection list.
  kinds: string[] | null;
  // Kinds shown generously; other groups start compact.
  focus: string[] | null;
  // Search kind used for the start picker and empty search.
  start: string;
  startTitle: Key;
  // Raw evidence fields promoted to "key facts", in order.
  facts: string[];
  crosswalk: boolean;
  research: boolean;
};
const clinical = [
  "がん種 / Cancer type",
  "構成薬剤（一般名） / Constituent drugs",
  "投与間隔（日） / Interval (days)",
  "催吐リスク / Emetic risk",
  "投与内容（抽出・原本確認） / Dosing (extracted, check original)",
  "備考（抽出） / Remarks (extracted)",
  "投与経路 / Route",
  "構成薬剤数 / Drug count",
  "関連ICD-10 / Reference ICD-10",
  "使用がん種 / Cancer types",
  "商品名（例） / Brand example",
  "薬効分類名 / Category name",
  "cancer",
  "Extracted text · check original layout",
];
export const roles: Record<Role, RoleConfig> = {
  doctor: {
    label: ["医師", "Doctor"],
    hint: [
      "がん種 → レジメン → 構成薬剤を中心に表示",
      "Cancer → regimen → drugs",
    ],
    kinds: [
      "Cancer",
      "Disease",
      "ICD-10",
      "Regimen",
      "Hospital regimen",
      "Ingredient",
      "Listed substance",
      "Brand example",
      "Emetic risk",
    ],
    focus: [
      "Regimen",
      "Hospital regimen",
      "Ingredient",
      "Listed substance",
      "Cancer",
    ],
    start: "Cancer",
    startTitle: "startDoctor",
    facts: clinical,
    crosswalk: false,
    research: false,
  },
  pharmacist: {
    label: ["薬剤師", "Pharmacist"],
    hint: [
      "成分 → 製品・薬価・YJ・HOTコードを中心に表示",
      "Ingredient → products and codes",
    ],
    kinds: [
      "Regimen",
      "Hospital regimen",
      "Ingredient",
      "Listed substance",
      "Brand example",
      "Category",
      "ATC",
      "NHI",
      "YJ",
      "HOT7",
      "HOT9",
      "HOT13",
      "Claims",
      "Product",
      "Emetic risk",
    ],
    focus: [
      "NHI",
      "Product",
      "YJ",
      "HOT7",
      "HOT9",
      "HOT13",
      "Claims",
      "Ingredient",
      "Listed substance",
    ],
    start: "All substances",
    startTitle: "startPharm",
    facts: [
      "構成薬剤（一般名） / Constituent drugs",
      "投与経路 / Route",
      "商品名（例） / Brand example",
      "薬効分類コード / Category code",
      "薬効分類名 / Category name",
      "maker",
      "strength",
      "薬価（円） / NHI price (yen)",
      "先発医薬品 / Brand",
      "後発医薬品 / Generic",
      "バイオ後続品 / Biosimilar",
      "後発品のある先発品 / Brand with generic",
      "包装 / Package",
      "販売会社 / Distributor",
      "dosageGroup",
      "expiry",
      "投与間隔（日） / Interval (days)",
      "催吐リスク / Emetic risk",
      "投与内容（抽出・原本確認） / Dosing (extracted, check original)",
      "備考（抽出） / Remarks (extracted)",
      "Extracted text · check original layout",
    ],
    crosswalk: true,
    research: false,
  },
  researcher: {
    label: ["研究者", "Researcher"],
    hint: [
      "すべての関係・根拠・検証情報を表示",
      "All relationships, evidence and review",
    ],
    kinds: null,
    focus: null,
    start: "All regimens",
    startTitle: "startResearch",
    facts: clinical,
    crosswalk: true,
    research: true,
  },
};
export const roleIds = Object.keys(roles) as Role[];
