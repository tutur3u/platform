import type React from 'react';
import Footer from '@/components/layouts/Footer';
import MusicPlayer from '@/components/layouts/MusicPlayer';
import SiteBackground from '@/components/layouts/SiteBackground';
import Snowfall from '@/components/layouts/Snowfall';
import Navbar from '../navbar';

interface LayoutProps {
  children: React.ReactNode;
}

export default function Layout({ children }: LayoutProps) {
  return (
    <>
      <SiteBackground />
      <Snowfall />
      <Navbar hideMetadata />
      {/* Clip slide-in animations: they widen the page on phones, which shifts
          fixed elements such as the music button. */}
      <div id="main-content" className="flex flex-col overflow-x-clip pt-16">
        {children}
      </div>
      <Footer />
      <MusicPlayer />
    </>
  );
}
