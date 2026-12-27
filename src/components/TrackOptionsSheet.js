import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { BlurView } from 'expo-blur';
import Ionicons from '@expo/vector-icons/Ionicons';
import ScaleTouchable from './ScaleTouchable';
import styles from '../theme/liquidGlassStyles';

export default function TrackOptionsSheet({
  visible,
  onClose,
  onRequestClose = onClose,
  currentSong,
  getDisplayTrack,
  onSearchLyrics,
  onEditMetadata,
  bottomInset,
}) {
  const track = currentSong ? getDisplayTrack(currentSong) : null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onRequestClose}>
      <View style={styles.optionsBackdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityLabel="Close track options"
        />
        <BlurView
          tint="dark"
          intensity={58}
          style={[styles.optionsSheet, { paddingBottom: Math.max(bottomInset, 20) }]}
        >
          <View style={styles.sheetHandle} />
          <Text style={styles.optionsTrackTitle} numberOfLines={1}>{track?.title || 'Local Tracks'}</Text>
          <Text style={styles.optionsTrackArtist} numberOfLines={1}>{track?.artist || 'Phone storage'}</Text>
          <ScaleTouchable style={styles.optionsAction} onPress={onSearchLyrics}>
            <Ionicons name="search" size={20} color="#64D2FF" style={styles.optionsActionIcon} />
            <Text style={styles.optionsActionText}>Search Lyrics</Text>
          </ScaleTouchable>
          <ScaleTouchable style={styles.optionsAction} onPress={onEditMetadata}>
            <Ionicons name="pencil" size={19} color="#64D2FF" style={styles.optionsActionIcon} />
            <Text style={styles.optionsActionText}>Edit Track Metadata</Text>
          </ScaleTouchable>
          <ScaleTouchable style={styles.sheetCancelButton} onPress={onClose}>
            <Text style={styles.sheetCancelText}>Cancel</Text>
          </ScaleTouchable>
        </BlurView>
      </View>
    </Modal>
  );
}
