import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Text } from '../ui';

interface Props {
  readonly title: string;
  readonly onError: (error: Error) => void;
  readonly children: React.ReactNode;
}

interface State {
  readonly error: Error | null;
}

/** Keeps the list usable when one screen cannot be drawn. */
export class ScreenErrorBoundary extends React.Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error) {
    this.props.onError(error);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <ScrollView
        testID="preview-screen-error"
        contentContainerStyle={styles.content}
      >
        <Text variant="heading">{this.props.title}</Text>
        <Text variant="body-sm">{error.message}</Text>
      </ScrollView>
    );
  }
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 8 },
});
