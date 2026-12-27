import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ScaleTouchable from './ScaleTouchable';
import styles from '../theme/liquidGlassStyles';
import Ionicons from '@expo/vector-icons/Ionicons';

export default function LyricsSearchModal({
  visible,
  onClose,
  onRequestClose = onClose,
  manualQuery,
  setManualQuery,
  searchLyrics,
  searching,
  manualResults,
  selectLyrics,
  lyricError,
  pastedLyrics,
  setPastedLyrics,
  savePastedLyrics,
}) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onRequestClose}>
      <SafeAreaView style={styles.lyricsSearchScreen} edges={['top', 'bottom']}>
        <View style={styles.lyricsSearchHeader}>
          <ScaleTouchable style={styles.lyricsBackButton} onPress={onClose} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={18} color="rgba(245,247,250,0.62)" />
            <Text style={styles.lyricsBackText}>Back</Text>
          </ScaleTouchable>
          <Text style={styles.lyricsSearchTitle}>Search Lyrics</Text>
          <View style={styles.lyricsHeaderSpacer} />
        </View>

        <View style={styles.lyricsSearchInputRow}>
          <TextInput
            value={manualQuery}
            onChangeText={setManualQuery}
            onSubmitEditing={searchLyrics}
            placeholder="Song title — artist"
            placeholderTextColor="rgba(245,247,250,0.42)"
            returnKeyType="search"
            style={styles.lyricsSearchInput}
          />
          <ScaleTouchable
            style={[styles.manualSearchSubmit, (!manualQuery.trim() || searching) && styles.manualSearchDisabled]}
            onPress={searchLyrics}
            disabled={!manualQuery.trim() || searching}
          >
            {searching
              ? <ActivityIndicator size="small" color="#06080F" />
              : <Text style={styles.manualSearchSubmitText}>Search</Text>}
          </ScaleTouchable>
        </View>

        <FlatList
          data={manualResults}
          keyExtractor={(match, resultIndex) => `lyric-result-${match.id || resultIndex}-${resultIndex}`}
          style={styles.lyricsSearchResults}
          contentContainerStyle={styles.manualResultsContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={<Text style={styles.lyricsResultsHeading}>LRCLIB MATCHES</Text>}
          renderItem={({ item: match, index: resultIndex }) => (
            <ScaleTouchable
              key={`${match.id || resultIndex}-${resultIndex}`}
              style={styles.manualResultRow}
              onPress={() => selectLyrics(match)}
            >
              <View style={styles.manualResultTextWrap}>
                <Text style={styles.manualResultTitle} numberOfLines={1}>{match.trackName || 'Unknown track'}</Text>
                <Text style={styles.manualResultArtist} numberOfLines={1}>{match.artistName || 'Unknown artist'}</Text>
              </View>
              <View style={[styles.syncBadge, !match.syncedLyrics && styles.plainBadge]}>
                <Text style={styles.syncBadgeText}>{match.syncedLyrics ? 'Synced' : 'Plain'}</Text>
              </View>
            </ScaleTouchable>
          )}
          ListEmptyComponent={lyricError
            ? <Text style={[styles.lyricErrorText, styles.searchEmptyMessage]}>{lyricError}</Text>
            : null}
          ListFooterComponent={(
            <View style={styles.pasteLyricsSection}>
              <View style={styles.pasteLyricsDivider} />
              <Text style={styles.pasteLyricsTitle}>Paste Lyrics (LRC or Plain)</Text>
              <TextInput
                value={pastedLyrics}
                onChangeText={setPastedLyrics}
                placeholder="[00:12.00] Paste synced or plain lyrics here..."
                placeholderTextColor="#777777"
                multiline
                textAlignVertical="top"
                style={styles.pasteLyricsInput}
              />
              <ScaleTouchable
                style={[styles.savePastedButton, !pastedLyrics.trim() && styles.manualSearchDisabled]}
                onPress={savePastedLyrics}
                disabled={!pastedLyrics.trim()}
              >
                <Text style={styles.savePastedText}>Save Offline</Text>
              </ScaleTouchable>
            </View>
          )}
        />
      </SafeAreaView>
    </Modal>
  );
}
