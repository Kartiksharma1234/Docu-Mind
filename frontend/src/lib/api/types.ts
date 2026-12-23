import type { components } from "./schema";

type Schemas = components["schemas"];

export type User = Schemas["UserOut"];
export type Session = Schemas["SessionResponse"];
export type Workspace = Schemas["WorkspaceOut"];
export type DocumentRecord = Schemas["DocumentOut"];
export type DocumentStatus = DocumentRecord["status"];
export type DocumentDetail = Schemas["DocumentDetail"];
export type PageInfo = Schemas["PageOut"];
export type PageElements = Schemas["ElementList"];
export type PageElement = PageElements["items"][number];
export type ElementKind = PageElement["kind"];
