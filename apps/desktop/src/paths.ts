const WINDOWS_SEPARATOR = String.fromCharCode(92);

function isPathSeparator(character: string | undefined): boolean {
  return character === '/' || character === WINDOWS_SEPARATOR;
}

function isWindowsDrivePrefix(value: string): boolean {
  return /^[A-Za-z]:$/.test(value);
}

export function isWindowsRootPath(path: string): boolean {
  return (
    (path.length === 2 && isWindowsDrivePrefix(path)) ||
    (path.length === 3 && isWindowsDrivePrefix(path.slice(0, 2)) && isPathSeparator(path[2]))
  );
}

export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path);
}

export function trimTrailingSeparators(path: string): string {
  if (path === '/' || isWindowsRootPath(path)) {
    return path;
  }

  let end = path.length;
  while (end > 0 && isPathSeparator(path[end - 1])) {
    end -= 1;
  }

  return path.slice(0, end);
}

export function pathBaseName(path: string): string {
  const trimmedPath = trimTrailingSeparators(path);
  if (trimmedPath === '/' || isWindowsRootPath(trimmedPath)) {
    return trimmedPath;
  }

  const lastSeparator = Math.max(
    trimmedPath.lastIndexOf('/'),
    trimmedPath.lastIndexOf(WINDOWS_SEPARATOR)
  );
  return lastSeparator >= 0 ? trimmedPath.slice(lastSeparator + 1) : trimmedPath;
}

export function pathDirectoryName(path: string | null): string | null {
  if (!path) {
    return null;
  }

  const trimmedPath = trimTrailingSeparators(path);
  if (trimmedPath === '/' || isWindowsRootPath(trimmedPath)) {
    return null;
  }

  const lastSeparator = Math.max(
    trimmedPath.lastIndexOf('/'),
    trimmedPath.lastIndexOf(WINDOWS_SEPARATOR)
  );
  if (lastSeparator < 0) {
    return null;
  }

  if (lastSeparator === 0) {
    return trimmedPath[0];
  }

  if (lastSeparator === 2 && trimmedPath[1] === ':' && isPathSeparator(trimmedPath[2])) {
    return trimmedPath.slice(0, 3);
  }

  return trimmedPath.slice(0, lastSeparator);
}

export function isPathInsideDirectory(path: string, directoryPath: string): boolean {
  const normalizedPath = trimTrailingSeparators(path);
  const normalizedDirectory = trimTrailingSeparators(directoryPath);

  if (normalizedPath === normalizedDirectory) {
    return true;
  }

  if (normalizedDirectory === '/') {
    return normalizedPath.startsWith('/');
  }

  if (isWindowsRootPath(normalizedDirectory)) {
    return normalizedPath.toLowerCase().startsWith(normalizedDirectory.toLowerCase());
  }

  return (
    normalizedPath.startsWith(normalizedDirectory) &&
    isPathSeparator(normalizedPath[normalizedDirectory.length])
  );
}

function pathPrefix(path: string): string {
  if (path.startsWith('/')) {
    return '/';
  }

  const driveMatch = path.match(/^[A-Za-z]:/);
  return driveMatch ? driveMatch[0] : '';
}

function pathSegments(path: string): string[] {
  const prefix = pathPrefix(path);
  const start = prefix === '/' ? 1 : prefix.length;
  const remainder = path.slice(start).replace(/^[\\/]+/, '');
  return remainder ? remainder.split(/[\\/]+/).filter(Boolean) : [];
}

function joinPath(prefix: string, segments: string[]): string {
  if (prefix === '/') {
    return segments.length > 0 ? `/${segments.join('/')}` : '/';
  }

  if (isWindowsDrivePrefix(prefix)) {
    return segments.length > 0 ? `${prefix}/${segments.join('/')}` : `${prefix}/`;
  }

  return segments.join('/');
}

export function resolveDocumentPath(documentPath: string | null, targetPath: string): string | null {
  const rawTargetPath = targetPath.trim();
  if (!rawTargetPath) {
    return null;
  }

  if (isAbsolutePath(rawTargetPath)) {
    return trimTrailingSeparators(rawTargetPath);
  }

  if (rawTargetPath.startsWith('#') || /^[A-Za-z][A-Za-z\d+.-]*:/.test(rawTargetPath)) {
    return null;
  }

  const baseDirectory = pathDirectoryName(documentPath);
  if (!baseDirectory) {
    return null;
  }

  const prefix = pathPrefix(baseDirectory);
  const segments = pathSegments(baseDirectory);

  for (const segment of rawTargetPath.split(/[\\/]+/)) {
    if (!segment || segment == '.') {
      continue;
    }

    if (segment == '..') {
      if (segments.length > 0) {
        segments.pop();
      }
      continue;
    }

    segments.push(segment);
  }

  return joinPath(prefix, segments);
}

export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown|mdown|mkd)$/i.test(path);
}
