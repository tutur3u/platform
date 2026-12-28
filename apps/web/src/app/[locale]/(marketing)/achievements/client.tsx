'use client';

import { Badge } from '@ncthub/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@ncthub/ui/card';
import { CalendarIcon, TrophyIcon, UsersIcon } from '@ncthub/ui/icons';
import { cn } from '@ncthub/utils/format';
import { motion } from 'framer-motion';
import Image from 'next/image';
import { useEffect, useState } from 'react';
import Confetti from 'react-confetti';
import AchievementDialog from './achievement-dialog';
import type { Achievement } from './data';

const categoryColors = {
  Hackathon: 'default',
  Competition: 'default',
  Contest: 'outline',
  Tournament: 'secondary',
  Award: 'default',
} as const;

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.1,
    },
  },
};

const item = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0 },
};

export function TopThreeAchievements({
  achievements,
}: {
  achievements: Achievement[];
}) {
  const [windowDimensions, setWindowDimensions] = useState({
    width: 0,
    height: 0,
  });

  // Handle window resize and confetti
  useEffect(() => {
    const handleResize = () => {
      setWindowDimensions({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };

    window.addEventListener('resize', handleResize);
    handleResize();

    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  return (
    <>
      {/* Confetti Celebration */}
      <Confetti
        width={windowDimensions.width}
        height={windowDimensions.height}
        numberOfPieces={200}
        recycle={false}
        colors={['#FF5733', '#33FF57', '#3357FF', '#F3FF33', '#FF33F3']}
      />
      <motion.div
        variants={container}
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, amount: 0.2 }}
        className="mx-auto grid w-full grid-cols-1 gap-6 md:max-w-4xl md:grid-cols-2"
      >
        {achievements.map((achievement, index) => (
          <AchievementDialog
            key={achievement.name}
            achievement={achievement}
            trigger={
              <motion.div
                variants={item}
                className={cn(
                  index === 0 && 'col-span-1 md:col-span-2',
                  index === 1 && 'col-span-1',
                  index === 2 && 'col-span-1'
                )}
              >
                {index === 0 ? (
                  <SpecialAchievementCard achievement={achievement} />
                ) : (
                  <AchievementCard achievement={achievement} />
                )}
              </motion.div>
            }
          />
        ))}
      </motion.div>
    </>
  );
}

export function OtherAchievements({
  achievements,
}: {
  achievements: Achievement[];
}) {
  // No viewport amount: 20% of this list is taller than a phone screen.
  return (
    <motion.div
      variants={container}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true }}
      className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3"
    >
      {achievements.map((achievement) => (
        <AchievementDialog
          key={achievement.name}
          achievement={achievement}
          trigger={
            <motion.div variants={item}>
              <AchievementCard achievement={achievement} />
            </motion.div>
          }
        />
      ))}
    </motion.div>
  );
}

function TeamLine({ achievement }: { achievement: Achievement }) {
  const { teamName, teamMembers } = achievement;

  return (
    <>
      {teamName && <span className="font-medium">{teamName}</span>}
      {teamName && teamMembers.length > 0 && <span>•</span>}
      {teamMembers.length > 0 && (
        <span className="shrink-0">
          {teamMembers.length} {teamMembers.length === 1 ? 'member' : 'members'}
        </span>
      )}
    </>
  );
}

function SpecialAchievementCard({ achievement }: { achievement: Achievement }) {
  const [imageError, setImageError] = useState(false);

  return (
    <Card className="group relative aspect-square cursor-pointer overflow-hidden transition-all duration-200 hover:shadow-lg md:aspect-video">
      {/* Background Image */}
      <div className="absolute inset-0">
        {!imageError ? (
          <Image
            src={achievement.image}
            alt={achievement.name}
            fill
            priority
            sizes="(max-width: 767px) 100vw, 896px"
            className="object-cover transition-transform duration-200 group-hover:scale-105"
            onError={() => setImageError(true)}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-muted">
            <TrophyIcon className="h-24 w-24 text-muted-foreground" />
          </div>
        )}
        {/* Dark overlay for better text readability - reduces opacity on hover */}
        <div className="absolute inset-0 bg-linear-to-t from-black/80 via-black/40 to-black/20 transition-opacity duration-200 group-hover:from-black/50 group-hover:via-black/20 group-hover:to-black/10" />
      </div>

      {/* Content Overlay */}
      <div className="relative z-10 flex h-full flex-col p-6 transition-all duration-200 group-hover:opacity-90">
        {/* Main headers, kept low so they stay clear of faces */}
        <div className="flex flex-1 items-end justify-center pb-4">
          <div className="space-y-2 text-center sm:space-y-4">
            <h2 className="text-balance font-extrabold text-2xl text-white leading-tight sm:text-3xl md:text-4xl lg:text-5xl">
              {achievement.name}
            </h2>
            <h3 className="font-semibold text-white/95 text-xl sm:text-2xl md:text-3xl lg:text-4xl">
              {achievement.achievement}
            </h3>
          </div>
        </div>

        {/* Bottom section with team information and year */}
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-white/80">
          <span className="flex items-center gap-2">
            <UsersIcon className="h-5 w-5" />
            <TeamLine achievement={achievement} />
          </span>
          <span className="flex items-center gap-2">
            <CalendarIcon className="h-5 w-5" />
            {achievement.year}
          </span>
        </div>
      </div>
    </Card>
  );
}

function AchievementCard({ achievement }: { achievement: Achievement }) {
  const [imageError, setImageError] = useState(false);

  return (
    <Card className="group flex h-full cursor-pointer flex-col justify-between transition-all duration-200 hover:scale-[1.02] hover:shadow-lg">
      <CardHeader>
        <div className="relative mb-4 aspect-video w-full overflow-hidden rounded-lg bg-muted">
          {!imageError ? (
            <Image
              src={achievement.image}
              alt={achievement.name}
              fill
              sizes="(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 33vw"
              className="object-cover transition-transform duration-200 group-hover:scale-105"
              onError={() => setImageError(true)}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-muted">
              <TrophyIcon className="h-12 w-12 text-muted-foreground" />
            </div>
          )}
        </div>
        <div className="mb-2 flex items-center justify-between">
          <Badge
            variant={categoryColors[achievement.category]}
            className="text-xs"
          >
            {achievement.category}
          </Badge>
          <span className="flex items-center gap-1 text-muted-foreground text-sm">
            <CalendarIcon className="h-3 w-3" />
            {achievement.year}
          </span>
        </div>
        <CardTitle className="line-clamp-2 text-lg leading-tight">
          {achievement.name}
        </CardTitle>
        <CardDescription className="font-medium text-base text-foreground">
          {achievement.achievement}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-center gap-2 text-muted-foreground text-sm">
          <UsersIcon className="h-4 w-4" />
          <TeamLine achievement={achievement} />
        </div>
      </CardContent>
    </Card>
  );
}
