/**
 * ErrorBoundary — catches React render errors and reports to Sentry.
 * In dev: shows error message + stack trace for debugging.
 * In production: shows a minimal fallback UI with retry button.
 */
import React from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { Touchable } from './Touchable';
import { captureError } from '../lib/sentry';
import { colors } from '../theme';

interface Props {
  children: React.ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    captureError(error, {
      level: 'error',
      tags: { source: 'ErrorBoundary' },
      extra: { componentStack: info.componentStack ?? '' },
    });
  }

  render() {
    if (this.state.error) {
      if (__DEV__) {
        // Dev: show full error details for debugging
        return (
          <View style={s.container}>
            <Text style={s.devTitle}>Crescen crasheó</Text>
            <Text style={s.devMessage}>{this.state.error.message}</Text>
            <ScrollView style={s.devStack}>
              <Text style={s.devStackText}>{this.state.error.stack}</Text>
            </ScrollView>
            <Touchable style={s.button} onPress={() => this.setState({ error: null })}>
              <Text style={s.buttonText}>Reintentar</Text>
            </Touchable>
          </View>
        );
      }
      // Production: clean UI
      return (
        <View style={s.container}>
          <Text style={s.title}>Algo salió mal</Text>
          <Text style={s.body}>La app encontró un error inesperado.</Text>
          <Touchable style={s.button} onPress={() => this.setState({ error: null })}>
            <Text style={s.buttonText}>Reintentar</Text>
          </Touchable>
        </View>
      );
    }
    return this.props.children;
  }
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgScreen,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.textPrimary,
    fontFamily: 'Inter',
    marginBottom: 10,
  },
  body: {
    fontSize: 14,
    color: colors.textSecondary,
    fontFamily: 'Inter',
    textAlign: 'center',
    marginBottom: 24,
  },
  devTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.brand,
    marginBottom: 12,
  },
  devMessage: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 16,
  },
  devStack: {
    maxHeight: 300,
    width: '100%',
    marginBottom: 16,
  },
  devStackText: {
    fontSize: 10,
    color: colors.textFaint,
    fontFamily: 'monospace',
  },
  button: {
    backgroundColor: colors.brand,
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 14,
  },
  buttonText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#fff',
    fontFamily: 'Inter',
  },
});
