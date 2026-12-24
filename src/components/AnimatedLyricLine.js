import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, Text } from 'react-native';
import styles from '../theme/liquidGlassStyles';

export default function AnimatedLyricLine({ text, active, past, upcoming, onPress }) {
  const activeProgress = useRef(new Animated.Value(active ? 1 : 0)).current;
  const lineOpacity = useRef(new Animated.Value(active ? 1 : past ? 0.4 : upcoming ? 0.62 : 0.45)).current;
  const pressOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.spring(activeProgress, {
      toValue: active ? 1 : 0,
      speed: 18,
      bounciness: 4,
      useNativeDriver: true,
    }).start();
    Animated.timing(lineOpacity, {
      toValue: active ? 1 : past ? 0.4 : upcoming ? 0.62 : 0.45,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [active, past, upcoming, activeProgress, lineOpacity]);

  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => Animated.timing(pressOpacity, {
        toValue: 0.72,
        duration: 90,
        useNativeDriver: true,
      }).start()}
      onPressOut={() => Animated.timing(pressOpacity, {
        toValue: 1,
        duration: 140,
        useNativeDriver: true,
      }).start()}
      style={styles.lyricPressable}
    >
      <Animated.View style={[styles.lyricRowInner, { opacity: pressOpacity }]}>
        <Animated.View
          style={[
            styles.lyricAnimatedInner,
            {
              opacity: lineOpacity,
              transform: [
                { scale: activeProgress.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1.04] }) },
                { translateY: activeProgress.interpolate({ inputRange: [0, 1], outputRange: [3, -1] }) },
              ],
            },
          ]}
        >
          <Text includeFontPadding style={[styles.lyricLine, active && styles.activeLyricLine]}>
            {text}
          </Text>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}
