'use client';

export * from 'lucide-react';

// Compatibility aliases for icon names removed from newer lucide-react
// versions. Keep these exports so existing imports can move to the narrower
// Lucide subpath without losing aliases.
export {
  Circle as Chromium,
  Circle as ChromiumIcon,
  Circle as Codepen,
  Circle as CodepenIcon,
  Circle as Codesandbox,
  Circle as CodesandboxIcon,
  Circle as Dribbble,
  Circle as DribbbleIcon,
  Circle as Figma,
  Circle as FigmaIcon,
  Circle as Framer,
  Circle as FramerIcon,
  Circle as Github,
  Circle as GithubIcon,
  Circle as Gitlab,
  Circle as GitlabIcon,
  Circle as Pocket,
  Circle as PocketIcon,
  Circle as RailSymbol,
  Circle as RailSymbolIcon,
  Circle as Slack,
  Circle as SlackIcon,
  Circle as Trello,
  Circle as TrelloIcon,
  Circle as Twitch,
  Circle as TwitchIcon,
  Circle as Twitter,
  Circle as TwitterIcon,
  Circle as Youtube,
  Circle as YoutubeIcon,
} from 'lucide-react';

// Brand glyphs Lucide does not ship.
export {
  Facebook,
  FacebookIcon,
  Instagram,
  InstagramIcon,
  Linkedin,
  LinkedinIcon,
} from './brands';
