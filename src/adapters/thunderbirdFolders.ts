import { asArray, type TbAccount, type TbFolder } from "./thunderbirdTypes";

export function collectFolders(folders: readonly (TbFolder | null)[] | null | undefined): TbFolder[] {
  const collected: TbFolder[] = [];
  for (const folder of asArray(folders)) {
    collected.push(folder);
    if (Array.isArray(folder.subFolders)) collected.push(...collectFolders(folder.subFolders));
  }
  return collected;
}

export function accountFolders(account: TbAccount): readonly TbFolder[] {
  const direct = collectFolders(account.folders);
  const nested = collectFolders(account.rootFolder?.subFolders);
  return nested.length > 0 ? [...direct, ...nested] : direct;
}

export function matchesFolder(folder: TbFolder, included: ReadonlySet<string>): boolean {
  const types = [
    ...asArray(folder.specialUse).filter((item): item is string => typeof item === "string"),
    ...(typeof folder.type === "string" ? [folder.type] : []),
  ];
  return types.some((type) => included.has(type.toLowerCase()));
}

export function primaryFolderType(folder: TbFolder): string | undefined {
  if (typeof folder.type === "string") return folder.type;
  const first = asArray(folder.specialUse)[0];
  return typeof first === "string" ? first : undefined;
}
