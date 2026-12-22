import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { type Language, type Translate, translator } from './strings';

type Strings = { language: Language; t: Translate };

const StringsContext = createContext<Strings>({
  language: 'en',
  t: translator('en'),
});

export function StringsProvider({
  language,
  children,
}: {
  language: Language;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ language, t: translator(language) }),
    [language]
  );
  return <StringsContext value={value}>{children}</StringsContext>;
}

export const useStrings = () => useContext(StringsContext);
