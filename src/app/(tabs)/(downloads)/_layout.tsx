import { Stack } from 'expo-router';

export default function DownloadsStackLayout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }} />;
}
