import type { SVGProps } from 'react';

const base = (d: string | string[]) =>
  function Icon(p: SVGProps<SVGSVGElement>) {
    return (
      <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
        {(Array.isArray(d) ? d : [d]).map((x) => (
          <path key={x} d={x} />
        ))}
      </svg>
    );
  };

export const IconChat = base('M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z');
export const IconSettings = base(['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z']);
export const IconSos = base(['M12 9v4', 'M12 17h.01', 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z']);
export const IconSend = base(['m22 2-7 20-4-9-9-4Z', 'M22 2 11 13']);
export const IconBack = base('m15 18-6-6 6-6');
export const IconPlus = base(['M12 5v14', 'M5 12h14']);
export const IconLock = base(['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4']);
export const IconCheck = base('M20 6 9 17l-5-5');
export const IconChecks = base(['M18 6 7 17l-5-5', 'm22 10-7.5 7.5L13 16']);
export const IconClock = base(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 6v6l4 2']);
export const IconAlert = base(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 8v4', 'M12 16h.01']);
export const IconTimer = base(['M10 2h4', 'M12 14l3-3', 'M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z']);
export const IconMore = base(['M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z', 'M19 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z', 'M5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z']);
export const IconX = base(['M18 6 6 18', 'm6 6 12 12']);
export const IconShield = base('M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z');
export const IconPaperclip = base('m21.4 11.6-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5');
export const IconMic = base(['M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z', 'M19 10v2a7 7 0 0 1-14 0v-2', 'M12 19v3']);
export const IconPhone = base('M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z');
export const IconVideo = base(['m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11', 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z']);
export const IconUsers = base(['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M22 21v-2a4 4 0 0 0-3-3.9', 'M16 3.1a4 4 0 0 1 0 7.8']);
export const IconScreen = base(['M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M8 21h8', 'M12 17v4']);
export const IconPin = base(['M12 17v5', 'M9 10.8V5h6v5.8l2 3.2H7l2-3.2Z', 'M8 2h8']);
export const IconSearch = base(['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z', 'm21 21-4.3-4.3']);
export const IconCompose = base(['M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7', 'M18.4 2.6a2.1 2.1 0 1 1 3 3L12 15l-4 1 1-4Z']);
export const IconArchive = base(['M3 4h18v4H3z', 'M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8', 'M10 12h4']);
export const IconChevron = base('m9 18 6-6-6-6');
export const IconMoon = base('M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z');
export const IconBell = base(['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.9 1.9 0 0 0 3.4 0']);
export const IconPalette = base(['M12 22a10 10 0 1 1 10-10c0 2.8-2.2 4-4 4h-2a2 2 0 0 0-1.5 3.3A1.7 1.7 0 0 1 12 22Z', 'M7.5 10.5h.01', 'M12 7.5h.01', 'M16.5 10.5h.01']);
export const IconUser = base(['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z']);
export const IconDevices = base(['M4 6h12a1 1 0 0 1 1 1v8H3V7a1 1 0 0 1 1-1Z', 'M1 19h18', 'M20 10h2a1 1 0 0 1 1 1v8h-4']);
export const IconDownload = base(['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3']);
export const IconSparkle = base('M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z');
export const IconEye = base(['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z']);
export const IconLogout = base(['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9']);
export const IconMoreV = base(['M12 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z', 'M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z', 'M12 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z']);
export const IconTrash = base(['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6', 'M10 11v6', 'M14 11v6']);
export const IconBellOff = base(['M8.7 3.6A6 6 0 0 1 18 8c0 3 .8 5.2 1.6 6.6', 'M17 17H3s3-2 3-9c0-.6.1-1.2.3-1.8', 'M10.3 21a1.9 1.9 0 0 0 3.4 0', 'm2 2 20 20']);
export const IconUnread = base(['M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 0 1 14 4.3', 'M19 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z']);
export const IconUserX = base(['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'm17 8 5 5', 'm22 8-5 5']);
export const IconHome = base(['M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1Z']);
export const IconImage = base(['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z', 'm21 15-5-5L5 21']);
export const IconCamera = base(['M4 8a2 2 0 0 1 2-2h1.6l1.4-2h6l1.4 2H18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z', 'M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z']);
export const IconGlobe = base(['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M3.6 9h16.8', 'M3.6 15h16.8', 'M12 3a14 14 0 0 1 0 18', 'M12 3a14 14 0 0 0 0 18']);
export const IconLeaf = base(['M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z', 'M2 21c0-3 1.9-5.4 5.2-6.1 2.4-.5 4.9-1.9 5.8-3.9']);
export const IconDatabase = base(['M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3Z', 'M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3']);
export const IconFingerprint = base(['M12 11v3a8 8 0 0 1-1.5 4.7', 'M8.5 13.5V11a3.5 3.5 0 0 1 7 0v1.5', 'M5 15.5V11a7 7 0 0 1 12.9-3.8', 'M19 11v2c0 1.5-.2 3-.6 4.4', 'M15.4 16.5c-.3 1.4-.8 2.7-1.5 3.9']);
export const IconKeyboard = base(['M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z', 'M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8']);
export const IconOnline = base(['M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z']);
export const IconEyeOff = base(['M9.9 4.2A9.7 9.7 0 0 1 12 4c6.5 0 10 8 10 8a17 17 0 0 1-2.2 3.2', 'M6.6 6.6C3.6 8.4 2 12 2 12s3.5 8 10 8a9.6 9.6 0 0 0 5.4-1.6', 'M9.9 9.9a3 3 0 0 0 4.2 4.2', 'm2 2 20 20']);
export const IconMail = base(['M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z', 'm22 7-10 6L2 7']);
export const IconKey = base(['M15.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z', 'M12 11v11', 'M12 17h3', 'M12 20h2']);
export const IconReply = base(['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5V20']);
export const IconCopy = base(['M9 9h11v11H9z', 'M5 15H4V4h11v1']);
export const IconForward = base(['m15 14 5-5-5-5', 'M20 9H9.5A5.5 5.5 0 0 0 4 14.5V20']);
export const IconEdit = base(['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z']);
export const IconSmilePlus = base(['M22 11v1a10 10 0 1 1-9-10', 'M8 14s1.5 2 4 2 4-2 4-2', 'M9 9h.01', 'M15 9h.01', 'M16 5h6', 'M19 2v6']);
export const IconGamepad = base(['M6 11h4', 'M8 9v4', 'M15 12h.01', 'M18 10h.01', 'M17.3 5H6.7a4 4 0 0 0-3.96 3.43l-.9 6.3A2.7 2.7 0 0 0 6.5 17l2-2h7l2 2a2.7 2.7 0 0 0 4.66-2.27l-.9-6.3A4 4 0 0 0 17.3 5Z']);
