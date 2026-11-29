export const ATTACHMENT_LIMITS = {
  maxFiles: 5,
  maxTotalBytes: 10 * 1024 * 1024, // 10 MB total
  maxSingleFileBytes: 10 * 1024 * 1024,
  allowedExtensions: ['pdf', 'png', 'jpg', 'jpeg', 'docx', 'xlsx', 'pptx', 'txt', 'csv'] as const,
  allowedMimeTypes: [
    'application/pdf',
    'image/png',
    'image/jpeg',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'text/csv',
    'application/csv',
  ] as const,
};

export const DISALLOWED_DANGEROUS_EXTENSIONS = new Set([
  'exe', 'bat', 'cmd', 'com', 'msi', 'msp', 'scr', 'pif', 'vbs', 'vbe',
  'js', 'jse', 'wsf', 'wsh', 'ps1', 'psm1', 'sh', 'bash', 'zsh', 'dll',
  'so', 'dylib', 'app', 'dmg', 'pkg', 'deb', 'rpm', 'jar', 'class',
  'zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso', 'img', 'html', 'htm', 'svg',
]);
