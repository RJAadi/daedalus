<script lang="ts">
  interface Props {
    name: string;
    size?: number;
  }

  let { name, size = 24 }: Props = $props();
</script>

<svg class="i" width={size} height={size} fill="currentColor">
  <use href="#i-{name}"></use>
</svg>

<style>
  .i {
    display: block;
    flex: none;
  }
</style>
